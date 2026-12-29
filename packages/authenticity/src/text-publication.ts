import {
  enforceContentDeclaration, MAX_AI_ASSISTED_PUBLIC_GRAPHEMES,
  type ContentDeclarationDecision,
} from '../../contracts/src/content-policy.ts';
import { isUuidV7 } from './uuid.ts';
import type { ModerationProvider } from './moderation.ts';
import { MODERATION_PROVIDER_EVIDENCE_SCHEMA_VERSION } from './moderation.ts';
import { OPENAI_MODERATION_MODEL } from './research-config.ts';

export const TEXT_PUBLICATION_POLICY = 'lythaus-text-publication-v1' as const;
export const POST_SAFETY_CATEGORIES = [
  'harassment', 'harassment/threatening', 'hate', 'hate/threatening', 'illicit', 'illicit/violent',
  'self-harm', 'self-harm/instructions', 'self-harm/intent', 'sexual', 'sexual/minors', 'violence', 'violence/graphic',
] as const;

// Only the private Worker binding receives the body. The decision is bound to
// one immutable revision and contains neither text, model output nor scores.
export type TextCheck = Pick<ContentDeclarationDecision, 'body' | 'declaredCreationMode'> & { sourceEventId: string };
export type TextCheckService = (input: TextCheck) => Promise<unknown>;
export type AuthorshipFinding = 'clear' | 'flag' | 'inconclusive';
export type CheckVerdict = 'unsafe' | 'short' | 'clear' | 'flag' | 'inconclusive' | 'unavailable';
export type TextReceipt = Omit<TextCheck, 'body'> & {
  policy: typeof TEXT_PUBLICATION_POLICY;
  bodyHash: string;
  verdict: CheckVerdict;
};

function validSafetyMap(map: unknown): boolean {
  return !!map && typeof map === 'object' && !Array.isArray(map)
    && Object.keys(map).length === POST_SAFETY_CATEGORIES.length
    && POST_SAFETY_CATEGORIES.every(name => Object.hasOwn(map, name));
}

async function checkSafety(input: TextCheck, provider: Pick<ModerationProvider, 'analyseText'>) {
  if (!isUuidV7(input.sourceEventId)) return 'unavailable';
  const result = await provider.analyseText({ caseId: input.sourceEventId, text: input.body });
  const evidence = result.providerEvidence;
  if (result.provider !== 'openai' || result.modelVersion !== OPENAI_MODERATION_MODEL ||
      evidence?.schemaVersion !== MODERATION_PROVIDER_EVIDENCE_SCHEMA_VERSION ||
      evidence.status !== 'SUCCESS' || evidence.provider !== 'openai' ||
      evidence.model !== OPENAI_MODERATION_MODEL || evidence.errorCategory !== undefined ||
      !validSafetyMap(evidence.categories) || !validSafetyMap(evidence.categoryScores) ||
      !validSafetyMap(evidence.categoryAppliedInputTypes) || !POST_SAFETY_CATEGORIES.every(name => {
        const score = evidence.categoryScores[name];
        const types = evidence.categoryAppliedInputTypes[name];
        return typeof evidence.categories[name] === 'boolean' &&
          Number.isFinite(score) && score >= 0 && score <= 1 &&
          Array.isArray(types) && types.length <= 1 && types.every(type => type === 'text');
      })) return 'unavailable';
  const flagged = POST_SAFETY_CATEGORIES.some(name => evidence.categories[name]);
  if (flagged !== evidence.flagged || result.result !== (flagged ? 'BLOCK' : 'ALLOW')) return 'unavailable';
  return flagged ? 'unsafe' : 'safe';
}

export async function checkPublicText(
  input: TextCheck,
  safety: Pick<ModerationProvider, 'analyseText'>,
  screen: (body: string, revision: string) => Promise<AuthorshipFinding>,
): Promise<TextReceipt | null> {
  try {
    const declaration = enforceContentDeclaration(input);
    if (declaration.body !== input.body || !isUuidV7(input.sourceEventId) ||
        /[\0\uD800-\uDFFF]/u.test(input.body)) return null;
    const bytes = new TextEncoder().encode(input.body);
    if (bytes.length > 64 * 1024) return null;
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const bodyHash = Array.from(hash, b => b.toString(16).padStart(2, '0')).join('');
    const outcome = await checkSafety(input, safety);
    let verdict: CheckVerdict;
    if (outcome !== 'safe') verdict = outcome;
    else if (declaration.characterCount <= MAX_AI_ASSISTED_PUBLIC_GRAPHEMES) verdict = 'short';
    else verdict = await screen(input.body, input.sourceEventId);
    return { policy: TEXT_PUBLICATION_POLICY, sourceEventId: input.sourceEventId,
      declaredCreationMode: declaration.declaredCreationMode, bodyHash, verdict };
  } catch {
    // Do not expose the body, credentials or a provider exception to the caller.
    return null;
  }
}

export function readTextVerdict(
  receipt: unknown, declaration: ContentDeclarationDecision, bodyHash: string, sourceEventId: string,
): CheckVerdict {
  const result = receipt as Partial<TextReceipt> | null;
  if (!result || result.policy !== TEXT_PUBLICATION_POLICY || result.bodyHash !== bodyHash ||
      result.sourceEventId !== sourceEventId || result.declaredCreationMode !== declaration.declaredCreationMode ||
      !isUuidV7(sourceEventId) || !/^[0-9a-f]{64}$/.test(bodyHash)) return 'unavailable';
  if (result.verdict === 'unsafe' || result.verdict === 'inconclusive') return result.verdict;
  if (declaration.characterCount <= MAX_AI_ASSISTED_PUBLIC_GRAPHEMES) {
    return result.verdict === 'short' ? 'short' : 'unavailable';
  }
  return declaration.declaredCreationMode === 'human' && (result.verdict === 'clear' || result.verdict === 'flag')
    ? result.verdict : 'unavailable';
}
