export const group = 'lythaus_runtime';
const grantor = 'lythaus_migrations';
export const columns = {
  'editorial.publications': ['id','title','post_id','published_at'],
  'trust.reward_redemptions': ['id','user_id','reward_id','reward_level','reward_title','redeemed_at','status'],
};
export const expectedEntries = [['schema','editorial',grantor,group,'USAGE',false],
  ...Object.entries(columns).flatMap(([table,names]) => names.map(name => ['column',table + '.' + name,grantor,group,'SELECT',false]))];

// Extend only the result projection. Keep the reviewed catalog, PUBLIC defaults
// and role graph identical to those used for the original credential receipt.
export function runtimeCatalog(source) {
  const contract = source.trimEnd();
  const ending = 'FROM candidate c CROSS JOIN class a;';
  if (!contract.endsWith(ending)) throw Error('runtime_get_catalog_changed');
  return contract.slice(0,-ending.length) + `,
  (SELECT count(*)::int FROM effective_acl WHERE item IN (SELECT value::text FROM jsonb_array_elements($4::jsonb))) AS packet_entries,
  (SELECT count(DISTINCT item)::int FROM effective_acl WHERE item IN (SELECT value::text FROM jsonb_array_elements($4::jsonb))) AS distinct_entries,
  (SELECT encode(sha256(convert_to(string_agg(item,E'\\n' ORDER BY item COLLATE "C"),'UTF8')),'hex') FROM effective_acl
    WHERE item NOT IN (SELECT value::text FROM jsonb_array_elements($4::jsonb))) AS original_acl_sha256
` + ending;
}

export const connectorEntries = [...expectedEntries,
  ...['id','user_id','reward_id','reward_level','reward_title'].map(name =>
    ['column','trust.reward_redemptions.'+name,grantor,group,'INSERT',false])];
