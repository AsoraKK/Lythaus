import assert from 'node:assert/strict';
import test from 'node:test';
import { sha256Hex } from '../src/forensics.ts';
import { inspectPrivateOriginal } from '../src/private-original-review.ts';

const png = new Uint8Array([137,80,78,71,13,10,26,10, ...new TextEncoder().encode('C2PA XMP private GPS capture')]);
const snapshot = {
  bytes: png, contentType: 'image/png', expectedBytes: png.byteLength, checksum: await sha256Hex(png),
};

function verifyNoAuthority(summary) {
  assert.equal(summary.authorship, 'ABSTAIN');
  assert.equal(summary.safety, 'NOT_RUN');
  assert.equal(summary.reviewRequired, true);
  for (const field of ['publicationEligible','enforcementAuthority','reputationEligible']) {
    assert.equal(summary[field], false);
  }
  assert.doesNotMatch(JSON.stringify(summary), /GPS|capture|XMP|checksum"|bytes"|objectKey|sha256|filename|exif/i);
}

test('provenance hints are unverified and never expose the private original', async () => {
  const summary = await inspectPrivateOriginal(snapshot);
  verifyNoAuthority(summary);
  assert.equal(summary.source, 'CHECKSUM_MATCHED');
  assert.equal(summary.provenanceMarker, 'PRESENT_UNVERIFIED');
  assert.equal(summary.metadataPresent, true);
});

test('a photo without provenance metadata gives no authorship or safety verdict', async () => {
  const bytes = new Uint8Array([0xff,0xd8,0xff,0xd9]);
  const summary = await inspectPrivateOriginal({
    bytes, contentType: 'image/jpeg', expectedBytes: bytes.byteLength, checksum: await sha256Hex(bytes),
  });
  verifyNoAuthority(summary);
  assert.equal(summary.source, 'CHECKSUM_MATCHED');
  assert.equal(summary.provenanceMarker, 'ABSENT');
});

test('missing or mismatched originals cannot inherit provenance from a derivative', async () => {
  for (const change of [{bytes: undefined}, {checksum:'f'.repeat(64)}, {expectedBytes:12}, {contentType:'image/webp'}]) {
    const summary = await inspectPrivateOriginal({ ...snapshot, ...change });
    verifyNoAuthority(summary);
    assert.equal(summary.source, 'bytes' in change ? 'ORIGINAL_UNAVAILABLE' : 'INTEGRITY_MISMATCH');
    assert.equal(summary.provenanceMarker, undefined);
  }
});
