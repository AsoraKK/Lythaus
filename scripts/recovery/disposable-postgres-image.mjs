import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const digest = 'sha256:97fb53376be3e4fb1a8a61421daa69dcc3bf2fa39bda3259f5245f9a455af1a9';
const upstream = 'docker.io/library/postgres@' + digest;
const mirror = 'mirror.gcr.io/library/postgres@' + digest;

export function acquireDisposablePostgres(pull = image => spawnSync('docker', ['pull', image], {
  encoding:'utf8', timeout:120_000, maxBuffer:4*1024*1024,
})) {
  const primary = pull(upstream);
  if (primary.status === 0 && !primary.error) return upstream;
  const failure = primary.stderr ?? '';
  if (primary.error || !/\b(?:500|502|503|504)\b/.test(failure)
    || /\b(?:401|403|denied|digest mismatch)\b/i.test(failure)) {
    throw Error('Official PostgreSQL image pull failed');
  }
  const cached = pull(mirror);
  if (cached.status !== 0 || cached.error) throw Error('Pinned PostgreSQL image unavailable from both registries');
  return mirror;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(acquireDisposablePostgres()); }
  catch (error) { console.error(error.message); process.exitCode=1; }
}
