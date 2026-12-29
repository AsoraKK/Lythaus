// Offline comparison only. Inputs are observations, never evidence of their own
// provenance, authenticated recovery, protected-field readability or cleanup.
import { isDeepStrictEqual as same } from 'node:util';
import { qualifyChild } from '../ci/one-cutover-recovery-native.mjs';
import { restartSample } from '../ci/new-core-primary-restart.mjs';
import { compare, check } from './native-integrity.mjs';

const minute = 60_000;
function time(value) {
  const ms = Date.parse(value);
  check(typeof value === 'string' && Number.isFinite(ms) &&
    new Date(ms).toISOString() === value, 'observation_timestamp');
  return ms;
}

// Provider timestamps may omit milliseconds or have microsecond precision.
// Keep the raw strings in receipts, compare them at the SQL marker's precision.
function providerTime(value) {
  const match=typeof value==='string' && /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,6}))?Z$/.exec(value);
  check(match,'provider_timestamp');
  return time(match[1]+'.'+(match[2]??'').padEnd(3,'0').slice(0,3)+'Z');
}

// Use the trusted capture times of the individual observations for freshness.
// The age of the complete rehearsal is a separate release check.
export function compareWrittenRestore({plan, backup, child, before, restored, after}) {
  check(Number.isSafeInteger(plan.start) && plan.end === plan.start + 120 * minute &&
    /^[a-z0-9]{12}$/.test(plan.backup) &&
    plan.name === 'clean-native-' + new Date(plan.start).toISOString().slice(0,10).replaceAll('-','') + '-a',
  'comparison_scope');
  const lineage = qualifyChild(plan, backup, child);
  const pre = before.marker, copy = restored.marker, post = after.marker;
  check(copy.branch === lineage.childId, 'child_identity');
  check(providerTime(lineage.started) <= providerTime(lineage.completed) &&
    providerTime(lineage.completed) < time(pre.snapshotAt) &&
    time(pre.snapshotAt) >= plan.start - 15 * minute &&
    time(before.observedAt) < plan.start + 15 * minute &&
    time(before.observedAt) <= providerTime(lineage.created) &&
    providerTime(lineage.created) <= time(copy.snapshotAt) &&
    time(copy.snapshotAt) <= time(restored.observedAt) &&
    time(restored.observedAt) - time(copy.snapshotAt) < 2 * minute &&
    time(restored.observedAt) <= plan.start + 60 * minute &&
    time(restored.observedAt) < time(post.snapshotAt) &&
    time(after.observedAt) <= plan.end, 'comparison_order');

  // Retain the reviewed post-maintenance state of the written primary. Counters
  // and server start times belong to each server and must agree across primary
  // samples only. Data, schema, grants and pending work must match on all three.
  for (const sample of [before, after]) {
    const observed = restartSample(sample.marker, time(sample.observedAt), lineage.completed);
    check(observed.matches, 'written_primary');
  }
  compare(pre, post, true);
  compare(pre, copy, false);
  compare(post, copy, false);
  for (const key of ['effects','matrix','entries']) {
    check(same(copy.facts[key], pre.facts[key]) && same(copy.facts[key], post.facts[key]),
      'written_' + key);
  }
  const pressure = copy.facts.pressure;
  check(pressure?.clients === 0 && pressure.prepared === 0 && pressure.lock_waiters === 0,
    'child_activity');
  return {observationsMatch:true, tables:copy.tables, permissionEntries:copy.facts.entries,
    auditOnly:true, releaseAuthorized:false};
}
