/** All callers must additionally enforce active author, visibility, follow and block rules. */
export function companiesEnabled(env: {
  COMPANY_ACCOUNTS_ENABLED?: string;
  DISCOVERY_PERSONALISATION_ENABLED?: string;
}) {
  return env.COMPANY_ACCOUNTS_ENABLED === 'true' && env.DISCOVERY_PERSONALISATION_ENABLED === 'true';
}

export function allowOffer(viewer: '$1' | '$2', companies: boolean, post: 'p' | 'post' = 'p'): string {
  if (!companies) return `${post}.body NOT LIKE 'Promotion · %'`;
  return `(NOT EXISTS (SELECT 1 FROM social.company_promotions cp WHERE cp.post_id=${post}.id)
    OR (EXISTS (SELECT 1 FROM social.companies co WHERE co.representative=${post}.author_id AND co.status='verified')
      AND EXISTS (SELECT 1 FROM feed.discovery_preferences pref WHERE pref.user_id=${viewer}
        AND pref.settings->>'promotions'='true')
      AND NOT EXISTS (SELECT 1 FROM social.mutes m WHERE m.muter_id=${viewer} AND m.muted_id=${post}.author_id)))`;
}
