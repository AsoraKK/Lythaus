import base64
import copy
import hashlib
import io
import json
import tarfile
import unittest
from unittest.mock import patch

import npm_alias_review as review


class JestAliasReviewTests(unittest.TestCase):
    def setUp(self):
        self.alias = '@jest/react-is-19'
        version, specifier, organization, integrity, _ = review.RELEASES[self.alias]
        self.version = version
        self.source = f'https://registry.npmjs.org/react-is/-/react-is-{version}.tgz'
        self.package = {'name': 'react-is', 'version': version, 'license': 'MIT', 'repository': {
            'type': 'git', 'url': f'https://github.com/{organization}/react.git', 'directory': 'packages/react-is'}}
        self.metadata = copy.deepcopy(self.package)
        self.metadata['repository']['url'] = 'git+' + self.package['repository']['url']
        self.metadata['dist'] = {'integrity': integrity, 'tarball': self.source}
        row = {'ecosystem': 'npm', 'manifest': 'package-lock.json', 'name': self.alias, 'version': version}
        self.expected = {**row, 'aliasEvidence': {
            'path': 'node_modules/' + self.alias, 'lockfileVersion': 3, 'canonicalName': 'react-is',
            'resolved': self.source, 'integrity': integrity, 'license': 'MIT', 'development': True,
            'parentVersion': '30.5.1', 'specifier': specifier}}
        self.native = {**row, 'package_url': 'pkg:npm/%40jest/react-is-19@' + version,
                       'change_type': 'added', 'scope': 'development', 'license': None}
        self.comparison = {'expected': [self.expected], 'changes': [self.native]}

    def check(self, pages=lambda version, kind: [[]], denied=()):
        def fetch(url):
            if url == 'https://registry.npmjs.org/react-is/' + self.version:
                return json.dumps(self.metadata).encode()
            self.assertEqual(url, self.source)
            return b'fixture archive'
        with patch.object(review, 'check_archive') as archive:
            result = review.review_aliases(self.comparison, denied, fetch, pages)
            self.assertEqual(archive.call_count, len(result))
            return result

    def test_empty_native_license_requires_archive_and_all_canonical_advisory_types(self):
        calls = []
        def advisories(version, kind):
            calls.append((version, kind))
            return [[], []]
        receipt, = self.check(advisories)
        self.assertEqual(calls, [(self.version, kind) for kind in ('reviewed', 'unreviewed', 'malware')])
        self.assertEqual(receipt['packageUrl'], self.native['package_url'])
        self.assertEqual(receipt['canonicalPackageUrl'], 'pkg:npm/react-is@' + self.version)
        self.assertEqual(receipt['resolvedLicense'], 'MIT')
        self.assertEqual(receipt['advisories'], [])

    def test_different_lock_or_native_identity_cannot_borrow_the_review(self):
        for row, values in [
            (self.expected, {'version': '19.3.2', 'manifest': 'other/package-lock.json'}),
            (self.expected['aliasEvidence'], {'path': 'other/node_modules/' + self.alias, 'canonicalName': 'other',
             'resolved': 'https://other.invalid/archive.tgz', 'integrity': 'sha512-wrong', 'license': 'GPL-3.0',
             'specifier': 'npm:another-package@^19.0.0', 'parentVersion': '30.5.2', 'development': False}),
            (self.native, {'name': '@jest/other', 'version': '19.3.2', 'license': 'GPL-3.0',
             'scope': 'runtime', 'package_url': 'pkg:npm/react-is@' + self.version,
             'manifest': 'another/package-lock.json', 'change_type': 'removed'}),
        ]:
            for field, value in values.items():
                with self.subTest(field=field), patch.dict(row, {field: value}), self.assertRaises(ValueError):
                    self.check()
        for section in ('changes', 'expected'):
            with self.subTest(section=section), patch.dict(self.comparison, {section: []}), self.assertRaises(ValueError):
                self.check()
        with self.assertRaisesRegex(ValueError, 'LICENSE_POLICY'):
            self.check(denied={'MIT'})
        for field in ('integrity', 'tarball'):
            with patch.dict(self.metadata['dist'], {field: 'changed'}), self.assertRaisesRegex(ValueError, 'REGISTRY_INTEGRITY'):
                self.check()
        with patch.dict(self.metadata, {'name': 'another-package'}), self.assertRaisesRegex(ValueError, 'CANONICAL_IDENTITY'):
            self.check()

    def test_canonical_advisories_fail_closed_across_pages_and_types(self):
        def advisory(kind, severity):
            return {'type': kind, 'severity': severity, 'ghsa_id': 'fixture',
                    'vulnerabilities': [{'package': {'ecosystem': 'npm', 'name': 'react-is'}}]}
        for kind, severity in [('reviewed', 'high'), ('unreviewed', 'critical'), ('reviewed', 'unknown'), ('malware', 'low')]:
            with self.subTest(kind=kind, severity=severity), self.assertRaisesRegex(ValueError, 'SECURITY_POLICY'):
                self.check(lambda _, queried: [[], [advisory(kind, severity)]] if queried == kind else [[]])
        self.assertEqual(len(self.check(lambda _, kind: [[advisory(kind, 'low')]] if kind == 'reviewed' else [[]])[0]['advisories']), 1)
        for bad in ([], {}, [None], [[{**advisory('reviewed', 'low'), 'vulnerabilities': []}]]):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                self.check(lambda _, kind: bad)

    def test_archive_integrity_identity_and_complete_license_bytes_are_required(self):
        license_bytes = b'Synthetic license'
        def archive(package, texts):
            stream = io.BytesIO()
            with tarfile.open(fileobj=stream, mode='w:gz') as tar:
                for name, data in [('package/package.json', json.dumps(package).encode()), *[('package/LICENSE', t) for t in texts]]:
                    member = tarfile.TarInfo(name)
                    member.size = len(data)
                    tar.addfile(member, io.BytesIO(data))
            raw = stream.getvalue()
            return raw, 'sha512-' + base64.b64encode(hashlib.sha512(raw).digest()).decode('ascii')
        digest = hashlib.sha256(license_bytes).hexdigest()
        raw, sri = archive(self.package, [license_bytes])
        review.check_archive(raw, sri, digest, self.version, 'react')
        with self.assertRaisesRegex(ValueError, 'ARCHIVE_INTEGRITY'):
            review.check_archive(raw, 'changed', digest, self.version, 'react')
        for package, texts, reason in [(self.package, [b'Changed license'], 'LICENSE_TEXT'),
                (self.package, [], 'ARCHIVE_MEMBER'), (self.package, [license_bytes] * 2, 'ARCHIVE_MEMBER'),
                ({**self.package, 'name': 'other'}, [license_bytes], 'CANONICAL_IDENTITY')]:
            with self.subTest(reason=reason), self.assertRaisesRegex(ValueError, reason):
                review.check_archive(*archive(package, texts), digest, self.version, 'react')


if __name__ == '__main__':
    unittest.main()
