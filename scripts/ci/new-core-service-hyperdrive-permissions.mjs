// The inspector authenticates the group's exact ACL and membership graph before
// producing these rows. Compare the effective login rights with that same ACL.
export function deletesMatchReviewedGroup(checks) {
  const grants = new Set(checks.filter(row => row.category === 'reviewed grant'
    && row.kind === 'table' && row.privilege === 'DELETE' && row.actual === true).map(row => row.object));
  const inventory = checks.filter(row => row.category === 'deletion inventory' && row.privilege === 'DELETE');
  const seen = new Set();
  for (const row of inventory) {
    if (typeof row.object !== 'string' || !row.object || seen.has(row.object) || row.actual !== grants.has(row.object)) return false;
    seen.add(row.object);
  }
  return seen.size > 0 && [...grants].every(object => seen.has(object));
}
