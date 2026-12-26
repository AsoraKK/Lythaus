import { inspectMedia, sha256Hex } from './forensics.ts';
import { detectMediaMime, MAX_MEDIA_BYTES } from './media-intake.ts';

// A private provenance summary, deliberately separate from a detector verdict.
// Never return the original, EXIF values, location, names, URLs or object keys.
export async function inspectPrivateOriginal(input: {
  bytes?: Uint8Array; contentType: string; expectedBytes: number; checksum: string;
}) {
  const base = {
    version: 'private-original-review-v1',
    safety: 'NOT_RUN',
    authorship: 'ABSTAIN',
    reviewRequired: true,
    publicationEligible: false,
    reputationEligible: false,
    enforcementAuthority: false,
  } as const;
  const { bytes } = input;
  if (!bytes) return { ...base, source: 'ORIGINAL_UNAVAILABLE' } as const;
  if (!bytes.byteLength || bytes.byteLength > MAX_MEDIA_BYTES || bytes.byteLength !== input.expectedBytes ||
      detectMediaMime(bytes) !== input.contentType || await sha256Hex(bytes) !== input.checksum) {
    return { ...base, source: 'INTEGRITY_MISMATCH' } as const;
  }
  const { metadata, dimensions } = inspectMedia(bytes, input.contentType);
  return {
    ...base, source: 'CHECKSUM_MATCHED',
    provenanceMarker: metadata.c2paPresent ? 'PRESENT_UNVERIFIED' : 'ABSENT',
    metadataPresent: metadata.exifPresent || metadata.xmpPresent,
    dimensionsPresent: dimensions !== null,
  } as const;
}
