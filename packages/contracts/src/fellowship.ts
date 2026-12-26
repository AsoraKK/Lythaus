/** Proposed programme. Never use the historical Editorial or moderation role for admission. */
export const FELLOWSHIP_POLICY = 'fellowship-v1';
export const FELLOWSHIP_SPECIALTIES = [
  'Journalism', 'Science', 'Medicine', 'Law', 'Technology', 'Economics',
  'Education', 'Environment', 'Arts', 'Photography', 'Other professional practice',
] as const;

export class FellowshipRefusal extends Error {
  readonly status: number;
  constructor(reason: string, status = 400) {
    super(reason);
    this.status = status;
  }
}

export const requireId = (value: unknown): string => {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)) {
    throw new FellowshipRefusal('invalid_reference');
  }
  return value;
};

function text(value: unknown, maximum: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) {
    throw new FellowshipRefusal('invalid_fellowship_text');
  }
  return value.trim();
}

function shape(value: unknown, allowed: string[]): Record<string, unknown> {
  if (!value || Array.isArray(value) || typeof value !== 'object' ||
     Object.keys(value).some(k => !allowed.includes(k))) throw new FellowshipRefusal('invalid_fellowship_fields');
  return value as Record<string, unknown>;
}

export interface Citation { title: string; url: string }
function links(raw: unknown, maximum: number): Citation[] {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > maximum) throw new FellowshipRefusal('invalid_work_links');
  const seen = new Set<string>();
  return raw.map(entry => {
    const { title, url } = shape(entry, ['title', 'url']);
    // These URLs are text references. There is deliberately no server fetch or preview.
    const address = text(url, 1024);
    if (!URL.canParse(address)) throw new FellowshipRefusal('invalid_work_links');
    const parsed = new URL(address);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || seen.has(parsed.href) ||
        parsed.href.length > 1024 || /[\r\n]/.test(address)) throw new FellowshipRefusal('invalid_work_links');
    seen.add(parsed.href);
    return { title: text(title, 180), url: parsed.href };
  });
}

export function parseApplication(raw: unknown) {
  const { specialty, samples } = shape(raw, ['specialty', 'samples']);
  if (!FELLOWSHIP_SPECIALTIES.some(field => field === specialty)) throw new FellowshipRefusal('unknown_specialty');
  return { specialty: specialty as string, samples: links(samples, 5) };
}
export function parseAppeal(raw: unknown) {
  return text(shape(raw, ['statement']).statement, 1200);
}
export function parseReview(raw: unknown) {
  const { outcome, reason, independent } = shape(raw, ['outcome', 'reason', 'independent']);
  if (outcome === 'recuse') return { outcome, reason: null } as const;
  if (independent !== true || (outcome !== 'accept' && outcome !== 'decline')) throw new FellowshipRefusal('independence_required');
  return { outcome, reason: text(reason, 1000) } as const;
}

export function parseArticle(raw: unknown, correction: boolean) {
  const data = shape(raw, ['humanAuthored','title','article','method','disclosures','sources',
    ...(correction ? ['previousVersion','correction'] : [])]);
  if (data.humanAuthored !== true) throw new FellowshipRefusal('human_authorship_required');
  if (correction && (!Number.isSafeInteger(data.previousVersion) || Number(data.previousVersion) < 1)) {
    throw new FellowshipRefusal('invalid_version');
  }
  return {
    title: text(data.title, 180), article: text(data.article, 50000), method: text(data.method, 2000),
    disclosures: text(data.disclosures, 1000), sources: links(data.sources, 12),
    previousVersion: correction ? Number(data.previousVersion) : 0,
    correction: correction ? text(data.correction, 1200) : null,
  };
}

export type ReportContent = Omit<ReturnType<typeof parseArticle>, 'previousVersion'>;

/** The ordinary public post must contain every public field and remain unchanged. */
export function canonicalReportText(row: ReportContent): string {
  return [row.title, row.article, 'How we know\n' + row.method, 'Disclosures\n' + row.disclosures,
    'Sources\n' + row.sources.map(s => s.title + '\n' + s.url).join('\n'),
    ...(row.correction ? ['Correction\n' + row.correction] : [])].join('\n\n');
}
