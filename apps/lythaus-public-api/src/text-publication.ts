import type { DatabaseClient } from '@lythaus/db';
import { uuidv7, type Principal } from '@lythaus/security';
import type { ContentDeclarationDecision } from './product-policy.ts';
import {
  TEXT_PUBLICATION_POLICY, readTextVerdict, type TextCheckService,
} from '../../../packages/authenticity/src/text-publication.ts';

export type { TextCheckService };
export function requireTextFields(input: unknown, extraField?: 'parentId' | 'visibility') {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(key => key !== 'body' && key !== 'declaredCreationMode' && key !== extraField)) {
    throw new Error('unsupported_content_type');
  }
}

export type Publication = {
  state: 'allowed' | 'blocked';
  proof: {
    policy: typeof TEXT_PUBLICATION_POLICY;
    caseId: string;
    decisionId: string;
    verdict: 'short' | 'clear' | 'flag';
  };
};

type Refusal = { code: string; message: string; details: { appealEligible: boolean; caseId?: string } };
export const blockedAuthorship = (caseId: string): Refusal => ({
  code: 'AI_CONTENT_BLOCKED',
  message: 'The authorship check flagged this text as possibly AI-written. It was kept private. You can appeal this decision.',
  details: { appealEligible: true, caseId },
});

export async function checkPublication(
  service: TextCheckService | undefined, declaration: ContentDeclarationDecision, sourceEventId: string, bodyHash: string,
): Promise<Publication | { refusal: Refusal } | undefined> {
  // Only the production member entrypoint supplies this binding. Older entrypoints
  // can still quarantine a submission but cannot publish one.
  if (!service) return undefined;
  const { body, declaredCreationMode } = declaration;
  let receipt: unknown;
  try {
    receipt = await service({ sourceEventId, body, declaredCreationMode });
  } catch {
    receipt = null;
  }
  const verdict = readTextVerdict(receipt, declaration, bodyHash, sourceEventId);
  switch (verdict) {
    case 'unsafe':
      return { refusal: { code: 'content_blocked', message: 'This text failed the safety check. Edit it before trying again.',
        details: { appealEligible: false } } };
    case 'inconclusive':
    case 'unavailable':
      return { refusal: { code: 'publication_checks_' + verdict, details: { appealEligible: false },
        message: verdict === 'inconclusive'
          ? 'The authorship check was inconclusive. This text was not published.'
          : 'We couldn’t finish the checks. Nothing was published. Please try again.' } };
    default:
      return { state: verdict === 'flag' ? 'blocked' : 'allowed',
        proof: { policy: TEXT_PUBLICATION_POLICY, caseId: uuidv7(), decisionId: uuidv7(), verdict } };
  }
}

// Never hold a database session across external calls. Lock and revalidate the
// same account and session version immediately before changing visibility.
export async function lockPublishingAuthor(client: DatabaseClient, user: Principal): Promise<void> {
  const result = await client.query(
    `SELECT u.id FROM identity.users u JOIN identity.email_credentials c ON c.user_id=u.id
      WHERE u.id=$1 AND u.token_version=$2 AND u.status='active' AND NOT u.is_production_acceptance
        AND u.deleted_at IS NULL AND c.verified_at IS NOT NULL FOR UPDATE OF u,c`, [user.userId, user.tokenVersion]);
  if (result.rowCount !== 1) throw new Error('authentication_required');
}

// The source outbox event and the resolved case commit with this exact body.
// Jobs consumes the canonical event to record the audit and send notifications.
// No queue delivery, account level or future retry can confer visibility here.
export async function recordPublication(
  client: DatabaseClient, type: 'post' | 'comment', contentId: string, sourceEventId: string,
  declaration: ContentDeclarationDecision, result: Publication,
): Promise<void> {
  const { proof, state } = result;
  await client.query(
    `INSERT INTO moderation.cases (id, content_type, content_id, state, policy_version, source_event_id, resolved_at)
     VALUES ($1,$2,$3,'resolved',$4,$5,now())`, [proof.caseId, type, contentId, proof.policy, sourceEventId]);
  if (type !== 'post') return;
  await client.query(
    `INSERT INTO content.content_declarations
       (post_id, declared_creation_mode, public_label, detector_provider, detector_model_version,
        detector_signal, declaration_conflict, review_required)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$7)
     ON CONFLICT (post_id) DO UPDATE SET declared_creation_mode=EXCLUDED.declared_creation_mode,
       public_label=EXCLUDED.public_label, detector_provider=EXCLUDED.detector_provider,
       detector_model_version=EXCLUDED.detector_model_version, detector_signal=EXCLUDED.detector_signal,
       declaration_conflict=EXCLUDED.declaration_conflict, review_required=EXCLUDED.review_required, updated_at=now()`,
    [contentId, declaration.declaredCreationMode, state === 'allowed' ? declaration.publicLabel : null,
      'lythaus', proof.policy, JSON.stringify({ ...proof, sourceEventId }), state === 'blocked']);
}
