export type CustomSelection = {
  contentType: 'mixed' | 'text' | 'image' | 'video';
  sorting: 'newest' | 'following' | 'local' | 'relevant';
  includeKeywords: string[];
  excludeKeywords: string[];
  includeAccounts: string[];
  excludeAccounts: string[];
  isHome: boolean;
};

export function normalizeSelection(value: unknown): CustomSelection {
  const fail = (): never => {
    throw new Error('invalid_custom_feed_rule');
  };
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
  const filters = value as Record<string, unknown>;
  const keys = ['includeKeywords', 'excludeKeywords', 'includeAccounts', 'excludeAccounts'];
  if (Object.keys(filters).some((k) => ![...keys, 'sorting', 'isHome', 'contentType'].includes(k))) return fail();
  const normalizeList = (name: string) => {
    const words = filters[name] === undefined ? [] : filters[name];
    if (!Array.isArray(words) || words.length > 20) return fail();
    return [
      ...new Set(
        words.map((v) => {
          if (typeof v !== 'string' || !v.trim() || v.length > 80 || /\p{Cc}/u.test(v)) return fail();
          return v.trim().normalize('NFC').toLowerCase().replace(/^@/, '');
        }),
      ),
    ];
  };
  const { sorting, contentType, isHome } = filters;
  if (sorting !== 'newest' && sorting !== 'following' && sorting !== 'local' && sorting !== 'relevant')
    return fail();
  if (contentType !== 'mixed' && contentType !== 'text' && contentType !== 'image' && contentType !== 'video')
    return fail();
  if (typeof isHome !== 'boolean') return fail();
  return {
    sorting,
    contentType,
    isHome,
    includeKeywords: normalizeList('includeKeywords'),
    excludeKeywords: normalizeList('excludeKeywords'),
    includeAccounts: normalizeList('includeAccounts'),
    excludeAccounts: normalizeList('excludeAccounts'),
  };
}

export function applySelection<
  T extends {
    body: string;
    topic?: string | null;
    authorId: string;
    authorHandle?: string | null;
    format?: string;
    feedFollowsAuthor: boolean;
    regionCode?: string | null;
  },
>(rows: T[], f: CustomSelection, region: string | null) {
  const matches = rows.flatMap((row) => {
    if (f.sorting === 'following' && !row.feedFollowsAuthor) return [];
    if (f.sorting === 'local' && (!region || row.regionCode !== region)) return [];
    if (f.contentType !== 'mixed' && f.contentType !== (row.format ?? 'text')) return [];
    const author = (s: string) => s === row.authorId || s === row.authorHandle?.toLowerCase();
    if (f.excludeAccounts.some(author) || (f.includeAccounts.length && !f.includeAccounts.some(author))) return [];
    const content = [row.topic, row.body].join(' ').normalize('NFC').toLowerCase();
    const hits = f.includeKeywords.filter((word) => content.includes(word)).length;
    if ((f.includeKeywords.length && !hits) || f.excludeKeywords.some((term) => content.includes(term))) return [];
    return [{ row, hits }];
  });
  if (f.sorting === 'relevant') matches.sort((a, b) => b.hits - a.hits);
  return matches.map((m) => m.row);
}
