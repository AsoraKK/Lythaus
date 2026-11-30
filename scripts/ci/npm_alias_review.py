"""Resolve two Jest installation names against the reviewed canonical react-is releases."""
import base64
import hashlib
import io
import json
import subprocess
import tarfile
import urllib.request


# Each archive and its complete MIT license were checked independently. The two
# releases carry different copyright notices.
RELEASES = {
    '@jest/react-is-18': (
        '18.3.1', 'npm:react-is@^18.3.1', 'facebook',
        'sha512-/LLMVyas0ljjAtoYiPqYiL8VWXzUUdThrmU5+n20DZv+a+ClRoevUzw5JxU+Ieh5/c87ytoTBV9G1FiKfNJdmg==',
        '52412d7bc7ce4157ea628bbaacb8829e0a9cb3c58f57f99176126bc8cf2bfc85'),
    '@jest/react-is-19': (
        '19.3.1', 'npm:react-is@^19.2.5', 'react',
        'sha512-RRieF6IyxQBkcK6pP8xOHprLTPW6QjRkbGdImtqNme+/hYVwCZkLQLdlZGOhUqXwkS9IEynaGvPJtv6XB/cz0Q==',
        'da6d3703ed11cbe42bd212c725957c98da23cbff1998c05fa4b3d976d1a58e93'),
}


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ValueError('NPM_ALIAS_UNEXPECTED_REDIRECT')


def registry_bytes(url):
    with urllib.request.build_opener(NoRedirect()).open(url, timeout=30) as response:
        data = response.read(512 * 1024 + 1)
        require(response.status == 200 and response.url == url and len(data) <= 512 * 1024, 'NPM_ALIAS_REGISTRY_RESPONSE')
        return data


def advisory_pages(version, kind):
    result = subprocess.run(['gh', 'api', '--hostname', 'github.com', '--paginate', '--jq', '@json', '--method', 'GET',
                             'advisories', '-f', 'ecosystem=npm', '-f', f'affects=react-is@{version}',
                             '-f', f'type={kind}', '-f', 'per_page=100'],
                            check=True, capture_output=True, timeout=60)
    return [json.loads(page) for page in result.stdout.splitlines()]


def identity(package, version, organization, registry=False):
    repo = f'https://github.com/{organization}/react.git'
    require(package['name'] == 'react-is' and package['version'] == version and package['license'] == 'MIT'
            and package['repository'] == {'type': 'git', 'url': ('git+' if registry else '') + repo,
                                          'directory': 'packages/react-is'}, 'NPM_ALIAS_CANONICAL_IDENTITY')


def check_archive(raw, integrity, license_digest, version, organization):
    actual = 'sha512-' + base64.b64encode(hashlib.sha512(raw).digest()).decode('ascii')
    require(actual == integrity, 'NPM_ALIAS_ARCHIVE_INTEGRITY')
    with tarfile.open(fileobj=io.BytesIO(raw), mode='r:gz') as archive:
        members = {}
        for member in archive:
            if member.name in ('package/package.json', 'package/LICENSE'):
                require(member.name not in members and member.isfile() and member.size <= 65536, 'NPM_ALIAS_ARCHIVE_MEMBER')
                members[member.name] = archive.extractfile(member).read()
    require(set(members) == {'package/package.json', 'package/LICENSE'}, 'NPM_ALIAS_ARCHIVE_MEMBER')
    identity(json.loads(members['package/package.json']), version, organization)
    require(hashlib.sha256(members['package/LICENSE']).hexdigest() == license_digest, 'NPM_ALIAS_LICENSE_TEXT')


def review_aliases(comparison, denied, fetch=registry_bytes, advisories=advisory_pages):
    def selected(row):
        return row.get('ecosystem', '').lower() == 'npm' and row.get('name') in RELEASES

    expected = [row for row in comparison['expected'] if selected(row)]
    changes = [row for row in comparison['changes'] if selected(row) and row['change_type'] == 'added']
    require(len(changes) == len(expected) == len({row['name'] for row in expected}), 'NPM_ALIAS_NATIVE_COVERAGE')
    receipts = []
    for row in expected:
        alias = row['name']
        version, specifier, organization, integrity, license_digest = RELEASES[alias]
        source = f'https://registry.npmjs.org/react-is/-/react-is-{version}.tgz'
        purl = 'pkg:npm/%40' + alias[1:] + '@' + version
        matches = [change for change in changes if change['name'] == alias]
        require(len(matches) == 1 and matches[0]['version'] == version and matches[0]['manifest'] == 'package-lock.json'
                and matches[0]['scope'] == 'development' and matches[0]['package_url'] == purl
                and matches[0]['license'] in (None, 'MIT'), 'NPM_ALIAS_NATIVE_IDENTITY')
        require(row['version'] == version and row['manifest'] == 'package-lock.json' and row.get('aliasEvidence') == {
            'path': 'node_modules/' + alias, 'lockfileVersion': 3, 'canonicalName': 'react-is', 'resolved': source,
            'integrity': integrity, 'license': 'MIT', 'development': True,
            'parentVersion': '30.5.1', 'specifier': specifier}, 'NPM_ALIAS_LOCK_IDENTITY')
        require('MIT' not in denied, 'NPM_ALIAS_LICENSE_POLICY')
        metadata = json.loads(fetch(f'https://registry.npmjs.org/react-is/{version}'))
        identity(metadata, version, organization, registry=True)
        require(metadata['dist']['integrity'] == integrity and metadata['dist']['tarball'] == source, 'NPM_ALIAS_REGISTRY_INTEGRITY')
        check_archive(fetch(source), integrity, license_digest, version, organization)
        findings = []
        for kind in ('reviewed', 'unreviewed', 'malware'):
            pages = advisories(version, kind)
            require(isinstance(pages, list) and len(pages) > 0 and all(isinstance(page, list) for page in pages),
                    'NPM_ALIAS_ADVISORY_RESPONSE')
            for page in pages:
                for advisory in page:
                    require(advisory['type'] == kind and any(v['package'] == {'ecosystem': 'npm', 'name': 'react-is'}
                            for v in advisory['vulnerabilities']), 'NPM_ALIAS_ADVISORY_IDENTITY')
                    require(kind != 'malware' and advisory['severity'] in ('low', 'medium'), 'NPM_ALIAS_SECURITY_POLICY')
                    findings.append({'id': advisory['ghsa_id'], 'severity': advisory['severity'], 'type': kind})
        receipts.append({'packageUrl': purl, 'canonicalPackageUrl': f'pkg:npm/react-is@{version}',
                         'source': source, 'archiveIntegrity': integrity, 'licenseSha256': license_digest,
                         'resolvedLicense': 'MIT', 'advisorySource': 'https://api.github.com/advisories',
                         'advisoryTypes': ['reviewed', 'unreviewed', 'malware'], 'advisories': findings})
    return receipts
