/** Ranking deliberately has no popularity, emotion, plan or professional-role inputs. */
export const DISCOVERY_SHARES = [3, 7, 15, 25, 50] as const;
export type DiscoveryOptions = {
  mode: 'balanced' | 'strict' | 'newest';
  interests: string[];
  favourites: string[];
  excluded: string[];
  hiddenAuthors: string[];
  languages: string[];
  regions: string[];
  formats: string[];
  promotions: boolean;
};

export function discoveryOptions(value: unknown): DiscoveryOptions {
  const invalid = (): never => {
    throw new Error('invalid_discovery_preferences');
  };
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid();
  const obj = value as Record<string, unknown>;
  const keys = [
    'mode',
    'interests',
    'favourites',
    'excluded',
    'hiddenAuthors',
    'languages',
    'regions',
    'formats',
    'promotions',
  ];
  if (Object.keys(obj).some((k) => !keys.includes(k))) return invalid();
  const list = (key: string) => {
    const entries = obj[key] === undefined ? [] : obj[key];
    if (!Array.isArray(entries) || entries.length > 40) return invalid();
    const items = entries.map((v: unknown) => {
      if (typeof v !== 'string' || /[\p{Cc}\p{Cf}]/u.test(v)) return invalid();
      const term = v.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase();
      if (!term || term.length > 80 || !/[\p{L}\p{N}]/u.test(term)) return invalid();
      return term;
    });
    return [...new Set(items)];
  };
  const mode = obj.mode === undefined ? 'balanced' : obj.mode;
  if (mode !== 'balanced' && mode !== 'strict' && mode !== 'newest') return invalid();
  const interests = list('interests');
  const favourites = list('favourites');
  const excluded = list('excluded');
  const formats = list('formats');
  if (mode === 'strict' && !interests.length) return invalid();
  if (favourites.some((t) => !interests.includes(t)) || interests.some((t) => excluded.includes(t)))
    return invalid();
  if (formats.some((v) => !['article', 'text', 'image', 'video', 'artwork'].includes(v))) return invalid();
  if (obj.promotions !== undefined && typeof obj.promotions !== 'boolean') return invalid();
  return {
    mode,
    interests,
    favourites,
    excluded,
    formats,
    languages: list('languages'),
    hiddenAuthors: list('hiddenAuthors'),
    regions: list('regions'),
    promotions: obj.promotions === true,
  };
}

export interface DiscoveryCandidate {
  id: string;
  authorId: string;
  terms: string;
  handle: string | null;
  region: string | null;
  language: string | null;
  format: string;
  level: number | null;
  visible: number;
}

export function matchDiscovery(row: DiscoveryCandidate, options: DiscoveryOptions) {
  const allowed = (list: string[], value: string | null) =>
    !list.length || list.includes(value?.toLowerCase() ?? '');
  if (
    !allowed(options.languages, row.language) ||
    !allowed(options.regions, row.region) ||
    !allowed(options.formats, row.format) ||
    options.hiddenAuthors.some(
      (a) => a.replace(/^@/u, '') === (row.handle ?? '').toLowerCase() || a === row.authorId,
    )
  )
    return null;
  const text = row.terms.normalize('NFC').toLowerCase().replace(/\s+/gu, ' ');
  if (options.excluded.some((t) => text.includes(t))) return null;
  const match =
    options.favourites.find((t) => text.includes(t)) ?? options.interests.find((t) => text.includes(t));
  if (!match && options.mode === 'strict') return null;
  return { match, priority: match ? (options.favourites.includes(match) ? 2 : 1) : 0 };
}

export function discoveryLevel(level: number | null) {
  // The newcomer allocation is distribution only. This never awards benefits.
  return level && Number.isInteger(level) && level >= 1 && level <= 5 ? level : 1;
}

/** Redistribute unavailable capacity in proportion to the remaining target weights. */
export function feasibleShares(counts: number[], slots: number) {
  const output = DISCOVERY_SHARES.map(() => 0);
  const remaining = new Set(output.map((_, i) => i).filter((i) => counts[i] > 0));
  let rest = slots;
  while (remaining.size && rest > 0) {
    const sum = [...remaining].reduce((s, i) => s + DISCOVERY_SHARES[i], 0);
    const limited = [...remaining].filter((i) => counts[i] * sum < rest * DISCOVERY_SHARES[i]);
    if (!limited.length) {
      for (const i of remaining) output[i] = (rest * DISCOVERY_SHARES[i]) / sum;
      break;
    }
    for (const i of limited) {
      output[i] = counts[i];
      rest -= counts[i];
      remaining.delete(i);
    }
  }
  return output;
}

/** Input is a bounded newest-first window. Never expose its private scoring fields. */
export function rankDiscovery(
  rows: DiscoveryCandidate[],
  options: DiscoveryOptions,
  limit: number,
  recent: number[] = [0, 0, 0, 0, 0],
  random: () => number = Math.random,
) {
  const seen = new Set<string>();
  const pool = rows.flatMap((row) => {
    const result = matchDiscovery(row, options);
    if (!result || seen.has(row.id)) return [];
    seen.add(row.id);
    return [{ ...result, row, bucket: discoveryLevel(row.level) - 1, tie: random() }];
  });
  if (options.mode === 'newest') return { selected: pool.slice(0, limit), pending: pool.slice(limit) };
  const selected: typeof pool = [];
  const authors = new Set<string>();
  const impressions = DISCOVERY_SHARES.map((_, i) => Math.max(0, recent[i] ?? 0));
  const total = impressions.reduce((s, n) => s + n, 0);
  for (const priority of [2, 1, 0]) {
    const group = pool.filter((p) => p.priority === priority);
    while (selected.length < limit && group.length) {
      const fresh = group.filter((p) => !authors.has(p.row.authorId));
      const candidates = fresh.length ? fresh : group;
      const queues = DISCOVERY_SHARES.map((_, i) =>
        candidates.filter((p) => p.bucket === i).sort((a, b) => a.row.visible - b.row.visible || a.tie - b.tie),
      );
      const length = Math.min(limit - selected.length, candidates.length);
      const target = feasibleShares(
        queues.map((q) => new Set(q.map((p) => p.row.authorId)).size),
        length,
      );
      const n = target.reduce((s, t) => s + t, 0);
      const batch: typeof group = [];
      const used = DISCOVERY_SHARES.map(() => 0);
      const visited = new Set<string>();
      for (let k = 1; k <= Math.round(n); k++) {
        let best = -Infinity;
        let index = -1;
        for (let i = 0; i < queues.length; i++) {
          if (!queues[i].length) continue;
          // Cap catch-up to a single window. Missing inventory creates no long-term debt.
          const deficit = Math.max(
            -1,
            Math.min(1, ((total + selected.length) * DISCOVERY_SHARES[i]) / 100 - impressions[i]),
          );
          const score = (k * target[i]) / n - used[i] + deficit;
          if (score > best) {
            best = score;
            index = i;
          }
        }
        if (index < 0) break;
        const pick = queues[index].shift()!;
        used[index]++;
        batch.push(pick);
        visited.add(pick.row.authorId);
        queues[index] = queues[index].filter((p) => !visited.has(p.row.authorId));
        group.splice(group.indexOf(pick), 1);
      }
      if (!batch.length) break;
      for (const pick of batch) {
        authors.add(pick.row.authorId);
        impressions[pick.bucket]++;
      }
      // Randomise equivalent slots so a fixed page size cannot always place L5 first.
      for (let end = batch.length - 1; end > 0; end--) {
        const swap = Math.floor(random() * (end + 1));
        [batch[end], batch[swap]] = [batch[swap], batch[end]];
      }
      selected.push(...batch);
    }
  }
  const emitted = new Set(selected.map((s) => s.row.id));
  return { selected, pending: pool.filter((p) => !emitted.has(p.row.id)) };
}
