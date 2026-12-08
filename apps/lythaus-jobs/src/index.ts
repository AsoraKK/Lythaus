import { commentNotificationRecipientQuery, commentNotificationRevisionLockQuery } from '../../../packages/db/src/comment-notifications.ts';
import { applyApprovedSupportCompletionLimits, databaseExpectationsFromEnv, databaseReadinessResponse, inspectDatabaseIdentity, query, reconcileBudgetReservation, recordReputationSignal, recordUserActivity, refreshReputationProfile, reserveBudget, settleBudgetReservation, transaction, supportFeedbackPrivacyIsReady, exportSupportForPrivacy, exportSupportMessagesForPrivacy, purgeSupportForPrivacy, retainSupportBatch, type BudgetConfig, type DatabaseClient, type HyperdriveBinding, type ReputationMutationResult } from '@lythaus/db';
import type { EnvBindings } from '@lythaus/cloudflare-env';
import { evaluateAuthenticity, type AuthenticityEvaluation } from '@lythaus/authenticity';
import { ACTIVITY_POLICY_VERSION, APPEAL_POLICY, evaluateAppeal, selectAppealReviewers, type ActivityEventInput, type AppealReviewerCandidate, type AppealRiskClass, type AppealVote, type ReputationSignalType } from '@lythaus/contracts';
import { verifyStandardUploadBytes, UploadIntegrityError, readStandardDerivative, standardDerivativeMetadata, validStandardImageDimensions, type StandardDerivative } from '../../../packages/media/src/standard-upload.ts';
import { detectMediaMime, readBoundedRequestBody } from '../../../packages/authenticity/src/media-intake.ts';
import { sha256Hex as mediaSha256Hex } from '../../../packages/authenticity/src/forensics.ts';
import { json, logEvent } from '@lythaus/observability';
import { constantTimeEqual, decryptField, uuidv7 } from '@lythaus/security';
import { buildPrivacyDataPassport, decryptPrivatePassportIdentity, ensureWorkflowCreate, isCurrentContentModerationRevision, isCurrentProfileModerationRevision, legalHoldPlan, lockedAppealVote, moderationReputationSignal, parseContentModerationRevision, parseProfileModerationRevision, privacyRequestLifecyclePlan, queueRouteForEvent, reconcilePrivacyRequestPayload, reputationActivity, retentionCleanupPlan, reviewerReplacementPlan, securityAuditRetentionPlan, type PrivacyRequestPayload, type WorkflowCreateBinding } from './runtime-policy.ts';
import { exportContributionFeedback, purgeContributionFeedback } from './contribution-feedback-privacy.ts';
import { EMAIL_LIFECYCLE_QUEUE, handleTransactionalEmailLifecycleWebhook, processEmailLifecycleQueue, readTransactionalEmailDeliveryEvidence, relayTransactionalEmailOutbox, type TransactionalEmailRelayEnv } from './transactional-email-runtime.ts';
import { WorkflowEntrypoint } from 'cloudflare:workers';
import { deferRetainedExportErasure, lockExportPublication, prepareExportPublication } from './privacy-export-storage.ts';
import { deleteRecoverySource, findRecoverySource, writeRecoverySource } from '@lythaus/media/private-recovery';
import { processBetaEvent } from './authenticity-beta.ts';
import { processAlphaEvent } from './authenticity-alpha.ts';
import { reconcilePrivateAuthenticityExpiry } from './authenticity-expiry.ts';
import { deferMonthlyReputationAssessment, isMonthlyPermissionError, processMonthlyReputationAssessment, reconcileDeferredMonthlyReputation } from './monthly-reputation.ts';
import { processMonthlyEarningEvent, reconcileMonthlyEarning } from './monthly-earning.ts';
import { reconcileMonthlyAssembly } from './monthly-assembly.ts';
import { processMonthlyPeerParticipation, reconcileMonthlyPeerParticipation } from './monthly-peer-participation.ts';
import { processMonthlyRewardSnapshotEvent,reconcileMonthlyRewardSnapshots } from './monthly-reward-snapshots.ts';
import { readMonthlyReputationReportsForPassport } from './monthly-reputation-dsr.ts';
import { reconcileCommunityAppeals } from './community-appeals.ts';
import { identicalCommunityAppealOverride } from '../../../packages/db/src/community-appeal-closure.ts';
import { MONTHLY_EARNING_SOURCE_EVENTS } from '../../../packages/db/src/monthly-earning.ts';
import { MONTHLY_REPUTATION_POLICY_VERSION } from '../../../packages/contracts/src/monthly-reputation-policy.ts';
import { tombstoneBetaCases, purgeBetaMedia } from '../../../packages/db/src/authenticity-beta.ts';
import { scheduleAlphaPurge, purgeAlphaMedia } from '../../../packages/db/src/authenticity-alpha.ts';
import type { WorkflowEvent, WorkflowStep } from 'cloudflare:workers';
import { presentationPreferencesIdentityExportQuery, resetPresentationPreferences, validatedPresentationPreferencesIdentity } from './runtime-policy.ts';
import { reconcileSupportPrivacyDeletionLocations } from '../../../packages/db/src/support-feedback-privacy-runtime.ts';
import { exportOwnSupportContributionsForPrivacy } from '../../../packages/db/src/support-feedback-contributor-privacy.ts';
import { activityMeasurementPrivacyExport, activityMeasurementPrivacyDelete, activityMeasurementPrivacyReconcile, activityMeasurementRetentionCleanup, activityMeasurementScheduledWork } from './activity-measurement.ts';
import { handleJobsReputationSessionDiagnostic } from './reputation-session-diagnostic.ts';
import { JOBS_SESSION_PATH } from '../../../packages/contracts/src/jobs-reputation-session.ts';
import { runReputationTransaction } from './reputation-deleted-terminal.ts';
import { createTextReviewEvidence } from '../../../packages/authenticity/src/text-review-evidence.ts';
import { recordTextReviewDecisionEvidence } from './text-review-evidence.ts';
import { lockActiveTextReviewAuthor, readTextReviewSnapshot } from './text-review-runtime.ts';

interface Env extends TransactionalEmailRelayEnv {
  PRIVATE_EXPORT_RETAIN_ORIGINALS?: string;
  ERASURE_RECOVERY?: Parameters<typeof deleteRecoverySource>[0];
  WORKER_VERSION: NonNullable<EnvBindings['WORKER_VERSION']>;
  DB_JOBS_FRESH: HyperdriveBinding;
  DB_PRIVACY_FRESH: HyperdriveBinding;
  JOBS_REPUTATION_SESSION_DIAGNOSTIC_ENABLED?: string;
  MONTHLY_REPUTATION_SHADOW_RULES?: string;
  MONTHLY_REPUTATION_MAINTENANCE_RULES?: string;
  MONTHLY_REPUTATION_PEER_PARTICIPATION_RULES?: string;
  MONTHLY_REPUTATION_CONTEXT_RULES?: string;
  MONTHLY_REPUTATION_SNAPSHOT_RULES?: string;
  COMMUNITY_APPEAL_RULES_VERSION?: string;
  SUPPORT_FEEDBACK_POLICY?: string;
  MODERATION_QUEUE?: Queue;
  FEED_QUEUE?: Queue;
  NOTIFICATIONS_QUEUE?: Queue;
  MEDIA_QUEUE?: Queue;
  PRIVACY_QUEUE?: Queue;
  AUDIT_QUEUE?: Queue;
  MEDIA_QUARANTINE?: NonNullable<EnvBindings['MEDIA_QUARANTINE']>;
  MEDIA_APPROVED?: NonNullable<EnvBindings['MEDIA_APPROVED']>;
  IMAGES?: NonNullable<EnvBindings['IMAGES']>;
  PRIVATE_EXPORTS?: NonNullable<EnvBindings['PRIVATE_EXPORTS']>;
  ACCOUNT_DELETE?: WorkflowCreateBinding<{ subjectId: string; requestId: string }>;
  ACCOUNT_EXPORT?: WorkflowCreateBinding<{ subjectId: string; requestId: string }>;
  RETENTION_CLEANUP?: WorkflowCreateBinding<{ runId: string }>;
  APPEAL_LIFECYCLE?: WorkflowCreateBinding<{ appealId: string }>;
  BACKUP_VALIDATION?: WorkflowCreateBinding<{ runId: string }>;
  APPEAL_ASSIGNMENT_SECRET?: string;
}

function configuredSupportFeedbackPolicy(env: Env): unknown {
  const serialized = env.SUPPORT_FEEDBACK_POLICY;
  if (typeof serialized !== 'string' || serialized.length === 0 || new TextEncoder().encode(serialized).length > 32 * 1024) {
    throw new Error('support_policy_invalid');
  }
  try {
    const candidate: unknown = JSON.parse(serialized);
    return applyApprovedSupportCompletionLimits(candidate);
  } catch {
    throw new Error('support_policy_invalid');
  }
}

async function exportSupportFeedbackForPrivacy(env: Env, requestId: string, subjectId: string): Promise<unknown | undefined> {
  if (!await supportFeedbackPrivacyIsReady(env.DB_PRIVACY_FRESH)) return undefined;
  const policy = configuredSupportFeedbackPolicy(env);
  return transaction(env.DB_PRIVACY_FRESH, async client => {
    const contributions = await exportOwnSupportContributionsForPrivacy(client, requestId, subjectId, policy);
    if (contributions.items.length) throw new Error('support_privacy_export_pending');
    const items: Array<{ request: unknown; messages: readonly unknown[] }> = [];
    let requestCursor: string | null = null;
    for (let requestPage = 0; requestPage < 1_000; requestPage += 1) {
      const page = await exportSupportForPrivacy(client, requestId, policy, requestCursor);
      for (const item of page.items) {
        const messages: unknown[] = [...item.messages];
        let messageCursor: number | null = item.nextMessageCursor;
        for (let messagePage = 0; messageCursor !== null; messagePage += 1) {
          if (messagePage >= 1_000) throw new Error('support_privacy_export_limit');
          const next = await exportSupportMessagesForPrivacy(client, requestId, item.request.id, policy, messageCursor, item.request.revision);
          messages.push(...next.items);
          if (next.nextCursor !== null && next.nextCursor <= messageCursor) throw new Error('support_privacy_export_limit');
          messageCursor = next.nextCursor;
        }
        items.push(Object.freeze({ request: item.request, messages: Object.freeze(messages) }));
      }
      if (page.nextRequestCursor === null) return Object.freeze({ requests: Object.freeze(items) });
      if (page.nextRequestCursor === requestCursor) throw new Error('support_privacy_export_limit');
      requestCursor = page.nextRequestCursor;
    }
    throw new Error('support_privacy_export_limit');
  });
}

async function purgeSupportFeedbackForPrivacy(env: Env, requestId: string): Promise<number> {
  if (!await supportFeedbackPrivacyIsReady(env.DB_PRIVACY_FRESH)) return 0;
  const policy = configuredSupportFeedbackPolicy(env);
  return transaction(env.DB_PRIVACY_FRESH, async client => {
    let scrubbedRecords = 0;
    for (let batch = 0; batch < 1_000; batch += 1) {
      const result = await purgeSupportForPrivacy(client, requestId, policy);
      scrubbedRecords += result.scrubbedRecords;
      if (!result.hasMore) return scrubbedRecords;
      if (result.scrubbedRecords === 0) throw new Error('support_privacy_batch_stalled');
    }
    throw new Error('support_privacy_batch_limit');
  });
}

async function recordDeletedSupportLocation(env: Env, subjectId: string): Promise<void> {
  if (!await supportFeedbackPrivacyIsReady(env.DB_PRIVACY_FRESH)) return;
  await query(env.DB_PRIVACY_FRESH, `
    INSERT INTO privacy.subject_data_locations
      (subject_id,store_type,resource_reference,entity_type,entity_id,authoritative_or_derived,retention_class,deletion_state,last_verified_at)
    SELECT $1,'planetscale','support.requests','support_subject',$1,'authoritative','audit','retained',now()
    WHERE EXISTS (SELECT 1 FROM support.requests WHERE submitter_id=$1)
    ON CONFLICT (subject_id,store_type,resource_reference,entity_type,entity_key)
    DO UPDATE SET deletion_state='retained',last_verified_at=now()`, [subjectId]);
}

async function deleteUnheldObject(env: Env, bucket: 'approved' | 'quarantine' | 'exports', subjectId: string, key: string): Promise<void> {
  if (await deleteRecoverySource(env.ERASURE_RECOVERY, { bucket, key, subjectId }) === 'held') {
    throw new Error('privacy_deletion_on_hold');
  }
}

function mediaStorage(key: string): 'approved' | 'quarantine' {
  if (key.startsWith('approved/')) return 'approved';
  if (key.startsWith('alpha-original/') || key.startsWith('beta-original/')) return 'quarantine';
  throw new Error('media_generation_unverified');
}

async function purgeSubjectAlpha(env: Env, subjectId: string, olderThan: string | null = null) {
  const cases = await query<{ case_id: string }>(env.DB_JOBS_FRESH, `SELECT case_id FROM moderation.authenticity_alpha
    WHERE owner_id=$1 AND purge_state<>'completed' AND ($2::interval IS NULL OR created_at<now()-$2::interval)`, [subjectId,olderThan]);
  for (const entry of cases.rows) {
    await scheduleAlphaPurge(env.DB_JOBS_FRESH, subjectId, entry.case_id, 'deleted');
    const result = await purgeAlphaMedia(env.DB_JOBS_FRESH, env.MEDIA_QUARANTINE, entry.case_id, env.ERASURE_RECOVERY);
    if (result.completed !== 1) {
      await requireNoAccountHold(env.DB_PRIVACY_FRESH, subjectId);
      const confirmed = await query(env.DB_JOBS_FRESH,
        "SELECT case_id FROM moderation.authenticity_alpha WHERE case_id=$1 AND owner_id=$2 AND purge_state='completed'", [entry.case_id, subjectId]);
      if (confirmed.rowCount !== 1) throw new Error('alpha_purge_pending');
    }
  }
  return true;
}

async function reconcileMonthlyReputationDataLocations(db: HyperdriveBinding, subjectId: string): Promise<void> {
  const adapter = await query<{ available: boolean }>(db,
    `SELECT to_regprocedure('privacy.reconcile_monthly_reputation_data_locations(uuid)') IS NOT NULL AS available`);
  if (adapter.rows[0]?.available) {
    await query(db, `SELECT privacy.reconcile_monthly_reputation_data_locations($1)`, [subjectId]);
  }
}

function hasReadinessAuthorization(request: Request, env: Env): boolean {
  const configured = env.DATABASE_READINESS_TOKEN;
  const supplied = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!configured || !supplied) return false;
  return constantTimeEqual(new TextEncoder().encode(configured), new TextEncoder().encode(supplied));
}

const TRANSACTIONAL_EMAIL_KEY_COMPATIBILITY_FIXTURE = 'lythaus:transactional-email-key-compatibility:v1';

async function proveTransactionalEmailKeyCompatibility(request: Request, env: Env): Promise<Response> {
  if (!hasReadinessAuthorization(request, env)) return new Response(null, { status: 404 });
  if (!env.TRANSACTIONAL_EMAIL_ENCRYPTION_KEY_V1) return new Response(null, { status: 503 });
  const body = await request.json().catch(() => null) as { ciphertext?: unknown; encryptionKeyVersion?: unknown } | null;
  if (!body || typeof body.ciphertext !== 'string' || body.encryptionKeyVersion !== 'v1') {
    return json({ error: 'compatibility_fixture_invalid' }, { status: 400, headers: { 'cache-control': 'private, no-store' } });
  }
  try {
    const plaintext = await decryptField({ ciphertext: body.ciphertext, encryptionKeyVersion: 'v1' }, env.TRANSACTIONAL_EMAIL_ENCRYPTION_KEY_V1);
    if (!constantTimeEqual(new TextEncoder().encode(plaintext), new TextEncoder().encode(TRANSACTIONAL_EMAIL_KEY_COMPATIBILITY_FIXTURE))) {
      return new Response(null, { status: 409 });
    }
  } catch {
    return new Response(null, { status: 409 });
  }
  return json({ status: 'compatible', workerVersionId: env.WORKER_VERSION.id, releaseTag: env.WORKER_VERSION.tag }, {
    headers: { 'cache-control': 'private, no-store' },
  });
}

function budgetConfig(env: Env): BudgetConfig {
  if (env.COST_BUDGET_ENABLED !== 'true') throw new Error('budget_not_configured');
  const value = (candidate: string | undefined, fallback: number): number => {
    const parsed = Number(candidate ?? fallback);
    if (!Number.isFinite(parsed)) throw new Error('budget_config_invalid');
    return parsed;
  };
  return {
    limitUsd: value(env.COST_BUDGET_LIMIT_USD, 100),
    warningUsd: value(env.COST_BUDGET_WARNING_USD, 70),
    optionalAnalysisUsd: value(env.COST_BUDGET_OPTIONAL_ANALYSIS_USD, 80),
    essentialOnlyUsd: value(env.COST_BUDGET_ESSENTIAL_ONLY_USD, 90),
    deepScanStopUsd: value(env.COST_BUDGET_DEEP_SCAN_STOP_USD, 95),
  };
}

async function withBudgetAdmission<T>(env: Env, input: { operation: string; operationClass: 'essential' | 'optional' | 'experiment'; estimatedCostUsd: number; idempotencyKey: string; provider?: string; correlationId?: string }, work: () => Promise<T>): Promise<T> {
  const provider = input.provider ?? 'workers-ai';
  const reservation = await reserveBudget(env.DB_JOBS_FRESH, {
    ...input,
    provider,
    period: new Date().toISOString().slice(0, 7),
    config: budgetConfig(env),
  });
  logEvent({ service: 'lythaus-jobs', event: 'budget_reservation', operation: input.operation, provider, status: reservation.status, estimatedCostUsd: input.estimatedCostUsd, projectedSpendUsd: reservation.projectedSpendUsd, reused: reservation.reused });
  if (reservation.status !== 'reserved') throw new Error('budget_operation_rejected');
  let result: T;
  try {
    result = await work();
  } catch (error) {
    await reconcileBudgetReservation(env.DB_JOBS_FRESH, {
      reservationId: reservation.id,
      actualCostUsd: input.estimatedCostUsd,
      provider,
      externalReference: input.idempotencyKey,
      reason: 'provider_error',
    });
    logEvent({ service: 'lythaus-jobs', event: 'budget_reconciliation', operation: input.operation, provider, status: 'reconciled', actualCostUsd: input.estimatedCostUsd });
    throw error;
  }
  try {
    await settleBudgetReservation(env.DB_JOBS_FRESH, {
      reservationId: reservation.id,
      actualCostUsd: input.estimatedCostUsd,
      provider,
      externalReference: input.idempotencyKey,
    });
    logEvent({ service: 'lythaus-jobs', event: 'budget_settlement', operation: input.operation, provider, status: 'committed', actualCostUsd: input.estimatedCostUsd });
  } catch {
    await reconcileBudgetReservation(env.DB_JOBS_FRESH, {
      reservationId: reservation.id,
      actualCostUsd: input.estimatedCostUsd,
      provider,
      externalReference: input.idempotencyKey,
      reason: 'settlement_error',
    });
    logEvent({ service: 'lythaus-jobs', event: 'budget_reconciliation', operation: input.operation, provider, status: 'reconciled', actualCostUsd: input.estimatedCostUsd });
  }
  return result;
}

async function simulateBudgetHardStop(env: Env): Promise<Record<string, unknown>> {
  const config = budgetConfig(env);
  const reservation = await reserveBudget(env.DB_JOBS_FRESH, {
    period: new Date().toISOString().slice(0, 7),
    operation: 'budget_hard_stop_simulation',
    operationClass: 'optional',
    estimatedCostUsd: config.limitUsd,
    idempotencyKey: `budget-simulation:${uuidv7()}`,
    provider: 'simulation',
    config,
  });
  return {
    simulation: 'budget_hard_stop',
    reservationStatus: reservation.status,
    providerCallPermitted: false,
    ledgerAvailable: true,
    readiness: reservation.status === 'rejected' ? 'pass' : 'fail',
  };
}

async function runWorkersAiWithBudget(env: Env, model: string, input: unknown, idempotencyKey: string, estimatedCostUsd = 0.004): Promise<unknown> {
  if (!env.AI) throw new Error('workers_ai_not_configured');
  const gatewayId = env.AI_GATEWAY_ID;
  if (gatewayId !== 'lythaus-ai') throw new Error('workers_ai_gateway_not_configured');
  return withBudgetAdmission(env, {
    operation: `workers_ai:${model}`,
    operationClass: 'optional',
    estimatedCostUsd,
    idempotencyKey,
    provider: 'workers-ai',
  }, () => env.AI!.run(model, input, {
    gateway: { id: env.AI_GATEWAY_ID as 'lythaus-ai', skipCache: true },
    collectLog: false,
    metadata: { application: 'lythaus', environment: env.ENVIRONMENT ?? 'unknown' },
  }));
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function recordAiEvidence(env: Env, input: {
  caseId: string;
  correlationId: string;
  inputHash: string;
  evidenceBundleHash: string;
  provider: string;
  modelId: string;
  gatewayId: string | null;
  promptTemplateVersion: string;
  reasoningSchemaVersion: string;
  toolVersions: Record<string, string>;
  policyVersion: string;
  responseHash: string;
  latencyMs: number;
  estimatedUsageUsd: number;
  actualUsageUsd: number;
}): Promise<void> {
  await query(env.DB_JOBS_FRESH,
    `INSERT INTO system.audit_events
       (id, action, target_type, target_id, reason_code, correlation_id, metadata)
     VALUES ($1, 'ai.reasoning.completed', 'content', $2, 'STRUCTURED_AI_EVIDENCE', $3, $4::jsonb)`,
    [uuidv7(), input.caseId, input.correlationId, JSON.stringify({
      inputHash: input.inputHash,
      evidenceBundleHash: input.evidenceBundleHash,
      provider: input.provider,
      modelId: input.modelId,
      gatewayId: input.gatewayId,
      promptTemplateVersion: input.promptTemplateVersion,
      reasoningSchemaVersion: input.reasoningSchemaVersion,
      toolVersions: input.toolVersions,
      policyVersion: input.policyVersion,
      responseHash: input.responseHash,
      latencyMs: input.latencyMs,
      estimatedUsageUsd: input.estimatedUsageUsd,
      actualUsageUsd: input.actualUsageUsd,
    })]
  );
}

interface Queue { send(body: unknown, options?: { contentType?: string }): Promise<void>; }
interface QueueMessage {
  id: string;
  body: { eventId?: string; eventType?: string; [key: string]: unknown };
  ack(): void;
  retry(options?: { delaySeconds: number }): void;
}

interface QueueBatch {
  queue: string;
  messages: QueueMessage[];
}

type ActivityWriteInput = Omit<ActivityEventInput, 'id' | 'createdAt'>;

async function recordActivityAndNotification(
  env: Env,
  input: ActivityWriteInput & { notification?: { type: string; entityId: string } },
): Promise<void> {
  await transaction(env.DB_JOBS_FRESH, async (client) => {
    const activity = await recordUserActivity(client, {
      ...input,
      id: uuidv7(),
      createdAt: new Date().toISOString(),
    });
    if (!input.notification) return;
    await client.query(
      `INSERT INTO feed.notifications
         (id, recipient_id, notification_type, entity_id, source_event_id, policy_version, activity_event_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT DO NOTHING`,
      [
        uuidv7(),
        input.userId,
        input.notification.type,
        input.notification.entityId,
        input.sourceEventId,
        input.policyVersion ?? ACTIVITY_POLICY_VERSION,
        activity.id,
      ],
    );
  });
}

interface CanonicalOutboxEvent {
  event_type: string;
  actor_id: string | null;
  payload: Record<string, unknown>;
  created_at: string;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

async function recordReputationActivity(
  client: DatabaseClient,
  mutation: ReputationMutationResult,
  sourceEventId: string,
  correlationId: string,
): Promise<void> {
  if (!mutation.created) return;
  const details = reputationActivity(mutation.disposition);
  await recordUserActivity(client, {
    id: uuidv7(),
    userId: mutation.profile.userId,
    eventType: details.eventType,
    category: 'reputation',
    source: 'jobs',
    sourceEventId,
    correlationId,
    title: details.title,
    explanation: details.explanation,
    result: details.result,
    reasonCode: mutation.event.explanationCode,
    policyVersion: mutation.event.policyVersion,
    objectType: mutation.event.contentId ? 'content' : 'reputation_event',
    objectId: mutation.event.contentId ?? mutation.event.id,
    reputationEffect: details.reputationEffect,
    appealable: mutation.disposition === 'negative',
    retentionClass: mutation.disposition === 'negative' || mutation.disposition === 'reversed' ? 'moderation' : 'ordinary',
    metadata: {
      pillar: mutation.event.pillar ?? 'none',
      levelBefore: mutation.previousLevel,
      levelAfter: mutation.profile.currentLevel,
      explanationCode: mutation.event.explanationCode,
    },
    createdAt: new Date().toISOString(),
  });
  if (mutation.profile.currentLevel === mutation.previousLevel) return;
  const promoted = mutation.profile.currentLevel > mutation.previousLevel;
  const levelActivity = await recordUserActivity(client, {
    id: uuidv7(),
    userId: mutation.profile.userId,
    eventType: promoted ? 'reputation.level_promoted' : 'reputation.level_demoted',
    category: 'reputation',
    source: 'jobs',
    sourceEventId,
    correlationId,
    title: promoted ? 'Reputation level increased' : 'Reputation level decreased',
    explanation: promoted
      ? 'Your current evidence and eligibility gates now qualify for a higher reputation level.'
      : 'Your current evidence or eligibility gates no longer qualify for the previous reputation level.',
    result: 'succeeded',
    policyVersion: mutation.event.policyVersion,
    objectType: 'reputation_profile',
    objectId: mutation.profile.userId,
    reputationEffect: promoted ? 'positive' : 'negative',
    appealable: !promoted,
    retentionClass: promoted ? 'ordinary' : 'moderation',
    metadata: {
      pillar: mutation.event.pillar ?? 'none',
      levelBefore: mutation.previousLevel,
      levelAfter: mutation.profile.currentLevel,
      explanationCode: promoted ? 'promotion_gates_satisfied' : 'promotion_gates_no_longer_satisfied',
    },
    createdAt: new Date().toISOString(),
  });
  await client.query(
    `INSERT INTO feed.notifications
       (id, recipient_id, notification_type, entity_id, source_event_id, policy_version, activity_event_id)
     SELECT $1, $2, $3, $2, $4, $5, $6
      WHERE COALESCE((SELECT rewards_enabled FROM feed.notification_preferences WHERE user_id = $2), true)
     ON CONFLICT DO NOTHING`,
    [uuidv7(), mutation.profile.userId, promoted ? 'reputation.level_promoted' : 'reputation.level_demoted', sourceEventId, mutation.event.policyVersion, levelActivity.id],
  );
}

async function canonicalOutboxEvent(
  client: DatabaseClient,
  eventId: string,
  eventType: string,
): Promise<CanonicalOutboxEvent> {
  const result = await client.query<CanonicalOutboxEvent>(
    `SELECT event_type, actor_id, payload, created_at
       FROM system.outbox_events
      WHERE id = $1 AND event_type = $2`,
    [eventId, eventType],
  );
  if (!result.rows[0]) throw new Error('reputation_source_event_invalid');
  return result.rows[0];
}

type NotificationPreferenceClass = 'always' | 'replies' | 'moderation' | 'rewards';

async function insertPreferenceAwareNotification(
  client: DatabaseClient,
  input: {
    recipientId: string;
    notificationType: string;
    entityId: string;
    sourceEventId: string;
    policyVersion: string;
    preferenceClass: NotificationPreferenceClass;
    activityEventId?: string;
  },
): Promise<void> {
  await client.query(
    `INSERT INTO feed.notifications
       (id, recipient_id, notification_type, entity_id, source_event_id, policy_version, activity_event_id)
     SELECT $1, $2, $3, $4, $5, $6, $7
      WHERE CASE $8
        WHEN 'replies' THEN COALESCE((SELECT replies_enabled FROM feed.notification_preferences WHERE user_id = $2), true)
        WHEN 'moderation' THEN COALESCE((SELECT moderation_enabled FROM feed.notification_preferences WHERE user_id = $2), true)
        WHEN 'rewards' THEN COALESCE((SELECT rewards_enabled FROM feed.notification_preferences WHERE user_id = $2), true)
        ELSE true
      END
     ON CONFLICT DO NOTHING`,
    [
      uuidv7(),
      input.recipientId,
      input.notificationType,
      input.entityId,
      input.sourceEventId,
      input.policyVersion,
      input.activityEventId ?? null,
      input.preferenceClass,
    ],
  );
}

async function processNotificationSource(message: QueueMessage, env: Env, eventId: string, eventType: string): Promise<void> {
  if (![
    'content.comment.published',
    'social.follow.created',
    'moderation.reviewer.qualification_changed',
  ].includes(eventType)) return;
  await transaction(env.DB_JOBS_FRESH, async (client) => {
    const source = await canonicalOutboxEvent(client, eventId, eventType);
    const payload = source.payload;
    if (eventType === 'content.comment.published') {
      await client.query(commentNotificationRevisionLockQuery, [eventId]);
      const recipient = await client.query<{ recipient_id: string; notification_type: string; comment_id: string }>(commentNotificationRecipientQuery, [eventId]);
      if (recipient.rows[0]) await insertPreferenceAwareNotification(client, {
        recipientId: recipient.rows[0].recipient_id,
        notificationType: recipient.rows[0].notification_type,
        entityId: recipient.rows[0].comment_id,
        sourceEventId: eventId,
        policyVersion: ACTIVITY_POLICY_VERSION,
        preferenceClass: 'replies',
      });
      return;
    }
    if (eventType === 'social.follow.created') {
      const followerId = stringValue(payload.followerId);
      const followedId = stringValue(payload.followedId);
      if (!followerId || !followedId || followerId === followedId) throw new Error('follow_notification_event_invalid');
      const allowed = await client.query(
        `SELECT 1 FROM identity.users recipient
          WHERE recipient.id = $1 AND recipient.status = 'active'
            AND NOT EXISTS (
              SELECT 1 FROM social.blocks block
               WHERE (block.blocker_id = $1 AND block.blocked_id = $2)
                  OR (block.blocker_id = $2 AND block.blocked_id = $1)
            )`,
        [followedId, followerId],
      );
      if (allowed.rowCount !== 0) await insertPreferenceAwareNotification(client, {
        recipientId: followedId,
        notificationType: 'social.follow_received',
        entityId: followerId,
        sourceEventId: eventId,
        policyVersion: ACTIVITY_POLICY_VERSION,
        preferenceClass: 'always',
      });
      return;
    }
    const reviewerId = stringValue(payload.reviewerId);
    if (!reviewerId) throw new Error('reviewer_notification_event_invalid');
    if (payload.state === 'suspended') {
      const assignments = await client.query<{ id: string; appeal_id: string }>(
        `SELECT assignment.id, assignment.appeal_id
           FROM moderation.appeal_assignments assignment
           JOIN moderation.appeals appeal ON appeal.id = assignment.appeal_id
          WHERE assignment.reviewer_id = $1
            AND assignment.state IN ('assigned', 'voted')
            AND appeal.state = 'open'
          FOR UPDATE OF assignment`,
        [reviewerId],
      );
      for (const assignment of assignments.rows) {
        await client.query(
          `UPDATE moderation.appeal_assignments
              SET state = 'recused', recused_at = now()
            WHERE id = $1 AND state IN ('assigned', 'voted')`,
          [assignment.id],
        );
        await client.query(
          `INSERT INTO system.outbox_events (id, event_type, aggregate_type, aggregate_id, actor_id, payload)
           VALUES ($1, 'moderation.appeal.reviewer_recused', 'appeal', $2, $3, $4::jsonb),
                  ($5, 'moderation.appeal.vote_locked', 'appeal', $2, $3, $6::jsonb)`,
          [
            uuidv7(),
            assignment.appeal_id,
            source.actor_id,
            JSON.stringify({ appealId: assignment.appeal_id, assignmentId: assignment.id }),
            uuidv7(),
            JSON.stringify({ appealId: assignment.appeal_id, reason: 'reviewer_suspended_recompute' }),
          ],
        );
      }
    }
    await insertPreferenceAwareNotification(client, {
      recipientId: reviewerId,
      notificationType: 'appeals.reviewer_qualification_changed',
      entityId: reviewerId,
      sourceEventId: eventId,
      policyVersion: APPEAL_POLICY.version,
      preferenceClass: 'moderation',
    });
  });
}

async function processAccountStandingRefresh(message: QueueMessage, env: Env, eventId: string): Promise<void> {
  await runReputationTransaction(env.DB_JOBS_FRESH, async (client) => {
    const source = await canonicalOutboxEvent(client, eventId, 'identity.account.status_changed');
    const userId = stringValue(source.payload.userId);
    if (!userId) throw new Error('account_status_event_invalid');
    const refreshed = await refreshReputationProfile(client, userId);
    if (refreshed.previousLevel === refreshed.profile.currentLevel) return;
    const promoted = refreshed.profile.currentLevel > refreshed.previousLevel;
    const activity = await recordUserActivity(client, {
      id: uuidv7(),
      userId,
      eventType: promoted ? 'reputation.level_promoted' : 'reputation.level_demoted',
      category: 'reputation',
      source: 'jobs',
      sourceEventId: eventId,
      correlationId: stringValue(message.body.correlationId) ?? eventId,
      title: promoted ? 'Reputation level increased' : 'Reputation level decreased',
      explanation: promoted
        ? 'Your account standing and current evidence again satisfy the higher level gates.'
        : 'Your account standing no longer satisfies the previous reputation level gates.',
      result: 'succeeded',
      policyVersion: refreshed.profile.policyVersion,
      objectType: 'reputation_profile',
      objectId: userId,
      reputationEffect: promoted ? 'positive' : 'negative',
      appealable: !promoted,
      retentionClass: 'moderation',
      metadata: {
        pillar: 'none',
        levelBefore: refreshed.previousLevel,
        levelAfter: refreshed.profile.currentLevel,
        explanationCode: promoted ? 'account_standing_restored' : 'account_standing_restricted',
      },
      createdAt: new Date().toISOString(),
    });
    await insertPreferenceAwareNotification(client, {
      recipientId: userId,
      notificationType: promoted ? 'reputation.level_promoted' : 'reputation.level_demoted',
      entityId: userId,
      sourceEventId: eventId,
      policyVersion: refreshed.profile.policyVersion,
      preferenceClass: 'rewards',
      activityEventId: activity.id,
    });
  });
}

async function processSingleReputationSignal(
  env: Env,
  input: {
    eventId: string;
    eventType: string;
    signalType: ReputationSignalType;
    subjectUserId: string;
    contentId?: string;
    moderationDecisionId?: string;
    appealId?: string;
    reversalReference?: string;
    occurredAt: string;
    correlationId: string;
  },
): Promise<void> {
  await runReputationTransaction(env.DB_JOBS_FRESH, async (client) => {
    const mutation = await recordReputationSignal(client, {
      id: uuidv7(),
      subjectUserId: input.subjectUserId,
      signalType: input.signalType,
      sourceEventId: input.eventId,
      contentId: input.contentId,
      moderationDecisionId: input.moderationDecisionId,
      appealId: input.appealId,
      reversalReference: input.reversalReference,
      occurredAt: input.occurredAt,
    });
    await recordReputationActivity(client, mutation, input.eventId, input.correlationId);
  });
}

async function processReputationSource(message: QueueMessage, env: Env, eventId: string, eventType: string): Promise<void> {
  if (![
    'content.post.published',
    'content.comment.published',
    'identity.email.verified',
    'profile.accountability_identity_declared',
    'profile.accountability_identity_removed',
    'moderation.content.blocked',
  ].includes(eventType)) return;
  const source = await transaction(env.DB_JOBS_FRESH, (client) => canonicalOutboxEvent(client, eventId, eventType));
  const payload = source.payload;
  if (payload.policyVersion === MONTHLY_REPUTATION_POLICY_VERSION) return;
  const correlationId = stringValue(message.body.correlationId) ?? eventId;
  const subjectUserId = stringValue(payload.authorId) ?? stringValue(payload.userId) ?? source.actor_id ?? undefined;
  if (!subjectUserId) throw new Error('reputation_subject_event_invalid');
  if (eventType === 'profile.accountability_identity_removed') {
    const original = await query<{ id: string }>(
      env.DB_JOBS_FRESH,
      `SELECT id FROM trust.reputation_events
        WHERE subject_user_id = $1
          AND event_type = 'accountability_identity_declared'
          AND status = 'effective'
        ORDER BY created_at DESC
        LIMIT 1`,
      [subjectUserId],
    );
    if (original.rows[0]) await processSingleReputationSignal(env, {
      eventId,
      eventType,
      signalType: 'reputation_event_reversal',
      subjectUserId,
      reversalReference: original.rows[0].id,
      occurredAt: source.created_at,
      correlationId,
    });
    return;
  }
  let signalType: ReputationSignalType | null = null;
  if (eventType === 'identity.email.verified') signalType = 'email_verified';
  if (eventType === 'profile.accountability_identity_declared') signalType = 'accountability_identity_declared';
  if (eventType === 'content.post.published' || eventType === 'content.comment.published') {
    signalType = payload.declaredCreationMode === 'human' ? 'qualifying_human_contribution' : 'ai_assisted_content';
  }
  if (eventType === 'moderation.content.blocked') signalType = moderationReputationSignal(stringValue(payload.reasonCode));
  if (!signalType) return;
  await processSingleReputationSignal(env, {
    eventId,
    eventType,
    signalType,
    subjectUserId,
    contentId: stringValue(payload.contentId),
    moderationDecisionId: stringValue(payload.decisionId),
    occurredAt: source.created_at,
    correlationId,
  });
}

async function processAppealReputationResolution(message: QueueMessage, env: Env, eventId: string): Promise<void> {
  const source = await transaction(env.DB_JOBS_FRESH, (client) => canonicalOutboxEvent(client, eventId, 'moderation.appeal.resolved'));
  const payload = source.payload;
  const appealId = stringValue(payload.appealId);
  const subjectUserId = stringValue(payload.subjectUserId);
  const finalDecision = stringValue(payload.finalDecision);
  if (!appealId || !subjectUserId || !finalDecision) throw new Error('appeal_reputation_event_invalid');
  if (finalDecision === 'overturn') return;
  if (finalDecision !== 'uphold') throw new Error('appeal_reputation_event_invalid');
  const resolved = await query(
    env.DB_JOBS_FRESH,
    `SELECT appeal.id
       FROM system.outbox_events source
       JOIN moderation.appeals appeal ON source.aggregate_type = 'appeal' AND source.aggregate_id = appeal.id
       JOIN moderation.cases moderation_case ON moderation_case.id = appeal.case_id
       JOIN moderation.appeal_outcomes outcome ON outcome.appeal_id = appeal.id
       LEFT JOIN content.posts post ON moderation_case.content_type = 'post' AND post.id = moderation_case.content_id
       LEFT JOIN content.comments comment ON moderation_case.content_type = 'comment' AND comment.id = moderation_case.content_id
      WHERE source.id = $1 AND appeal.id = $2 AND moderation_case.content_id = $3
        AND CASE moderation_case.content_type
          WHEN 'post' THEN post.author_id WHEN 'comment' THEN comment.author_id
          WHEN 'profile' THEN moderation_case.content_id WHEN 'account' THEN moderation_case.content_id
        END = $4
        AND appeal.state = 'resolved' AND outcome.state = 'resolved' AND outcome.final_decision = 'uphold'
        AND appeal.policy_version = $5 AND outcome.policy_version = $5`,
    [eventId, appealId, stringValue(payload.contentId), subjectUserId, APPEAL_POLICY.version],
  );
  if (resolved.rowCount !== 1) return;
  const correlationId = stringValue(message.body.correlationId) ?? appealId;
  const votes = await query<{ id: string; reviewer_id: string; decision: string }>(
    env.DB_JOBS_FRESH,
    `SELECT id, reviewer_id, decision FROM moderation.appeal_review_votes WHERE appeal_id = $1`,
    [appealId],
  );
  for (const vote of votes.rows) {
    if (vote.decision !== finalDecision) continue;
    await processSingleReputationSignal(env, {
      eventId: vote.id,
      eventType: 'moderation.appeal.resolved',
      signalType: 'reliable_review',
      subjectUserId: vote.reviewer_id,
      appealId,
      occurredAt: source.created_at,
      correlationId,
    });
  }
}

async function resolvePrivacyRequestPayload(env: Env, message: QueueMessage, eventId: string): Promise<PrivacyRequestPayload> {
  const payload = (message.body.payload ?? message.body) as { requestId?: unknown; requestType?: unknown };
  const outbox = await query<{ aggregate_id: string; actor_id: string | null; request_type: string | null }>(
    env.DB_JOBS_FRESH,
    `SELECT aggregate_id, actor_id, payload ->> 'requestType' AS request_type
       FROM system.outbox_events
      WHERE id = $1 AND event_type = 'privacy.request.created'`,
    [eventId],
  );
  const canonical = outbox.rows[0];
  return reconcilePrivacyRequestPayload({
    messageRequestId: payload.requestId,
    messageRequestType: payload.requestType,
    actorId: message.body.actorId,
    canonical: canonical ? {
      aggregateId: canonical.aggregate_id,
      actorId: canonical.actor_id,
      requestType: canonical.request_type,
    } : undefined,
  });
}

const AUTHENTICITY_PROVIDER = 'lythaus-authenticity-ai';
const AUTHENTICITY_POLICY = 'evaluation-only-v1';

function manualReviewEvaluation(kind: 'text' | 'image' | 'profile', modelId: string, reason: string): AuthenticityEvaluation {
  return {
    schemaVersion: 'lythaus-authenticity-v1',
    recommendation: 'review',
    reviewRequired: true,
    riskScore: 1,
    signals: [{ category: `${kind}_manual_review`, confidence: 1, rationale: reason }],
    modelId,
    policyVersion: AUTHENTICITY_POLICY,
  };
}

async function runAuthenticityEvaluation(env: Env, input: {
  kind: 'text' | 'image' | 'profile';
  content: string;
  contentId: string;
  declaredCreationMode?: string;
  textSourceEventId?: string;
}): Promise<{ evaluation: AuthenticityEvaluation; modelExecuted: boolean; latencyMs: number }> {
  const modelId = input.kind === 'image'
    ? env.AUTHENTICITY_IMAGE_MODEL ?? '@cf/meta/llama-3.1-8b-instruct-fast'
    : env.AUTHENTICITY_TEXT_MODEL ?? '@cf/meta/llama-3.1-8b-instruct-fast';
  if (env.AUTHENTICITY_AI_ENABLED !== 'true') {
    return { evaluation: manualReviewEvaluation(input.kind, modelId, 'Authenticity evaluation is disabled; human review is required.'), modelExecuted: false, latencyMs: 0 };
  }
  const estimatedCost = input.kind === 'image'
    ? Number(env.COST_AUTHENTICITY_IMAGE_ESTIMATE_USD ?? 0.01)
    : Number(env.COST_AUTHENTICITY_TEXT_ESTIMATE_USD ?? 0.004);
  const startedAt = Date.now();
  try {
    const evaluation = await evaluateAuthenticity({
      ...input,
      modelId,
      runModel: (model, modelInput, idempotencyKey) => runWorkersAiWithBudget(env, model, modelInput,
        input.kind === 'text' && input.textSourceEventId ? `${idempotencyKey}:${input.textSourceEventId}` : idempotencyKey, estimatedCost),
    });
    return { evaluation, modelExecuted: true, latencyMs: Date.now() - startedAt };
  } catch (error) {
    logEvent({ service: 'lythaus-jobs', event: 'authenticity_evaluation_failed', operation: input.kind, error: error instanceof Error ? error.message : 'evaluation_failed' });
    return {
      evaluation: manualReviewEvaluation(input.kind, modelId, 'Automated evaluation was unavailable; human review is required.'),
      modelExecuted: false,
      latencyMs: Date.now() - startedAt,
    };
  }
}

async function processPostModeration(message: QueueMessage, env: Env): Promise<void> {
  const eventId = typeof message.body.eventId === 'string' ? message.body.eventId : message.id;
  const revision = parseContentModerationRevision({
    eventId,
    payload: message.body.payload ?? message.body,
    contentIdField: 'postId',
  });
  const snapshot = await transaction(env.DB_JOBS_FRESH, client => readTextReviewSnapshot(client, { contentType: 'post',
    revision, eventType: message.body.eventType, communityAppealsEnabled: Boolean(env.COMMUNITY_APPEAL_RULES_VERSION), hashBody: sha256Hex,
  }));
  if (snapshot.state !== 'current') return;
  const post = snapshot.content;
  const inputHash = await sha256Hex(post.body);
  const prior = await query(env.DB_JOBS_FRESH,
    `SELECT 1 FROM moderation.detector_runs WHERE provider = $1 AND source_event_id = $2 LIMIT 1`,
    [AUTHENTICITY_PROVIDER, revision.sourceEventId]);
  if (prior.rowCount !== 0) return;
  const readiness = await transaction(env.DB_JOBS_FRESH, client => lockActiveTextReviewAuthor(client, post.author_id));
  if (readiness === 'unavailable') {
    logEvent({ service: 'lythaus-jobs', event: 'post_publishing_withheld', eventId: revision.sourceEventId,
      state: 'unknown', reasonCodes: ['account_lock_capability_unavailable'], publicationEligible: false });
    throw new Error('text_review_account_fence_unavailable');
  }
  if (readiness !== 'locked') return;
  const { evaluation, modelExecuted, latencyMs } = await runAuthenticityEvaluation(env, {
    kind: 'text', content: post.body, contentId: revision.contentId, declaredCreationMode: post.declared_creation_mode,
    textSourceEventId: revision.sourceEventId,
  });
  const textReviewEvidence = await createTextReviewEvidence({ contentType: 'post', revision,
    observation: { evaluation, modelExecuted } });
  logEvent({ service: 'lythaus-jobs', event: 'post_publishing_withheld', eventId: revision.sourceEventId,
    publicationEligible: false, reasonCodes: ['SAFETY_NOT_EVALUATED', 'NO_QUALIFIED_TEXT_AUTHORSHIP_DETECTOR'] });
  const modelVersion = evaluation.modelId;
  const responseHash = await sha256Hex(JSON.stringify(evaluation));
  const detectedContentClass = evaluation.signals[0]?.category ?? null;
  const declarationConflict = post.declared_creation_mode === 'human'
    && evaluation.signals.some((item) => /(^|[_:-])(ai|generated|synthetic)([_:-]|$)/i.test(item.category));
  const signal = JSON.stringify({ ...evaluation, textReviewEvidence });
  const applied = await transaction(env.DB_JOBS_FRESH, async (client) => {
    const account = await lockActiveTextReviewAuthor(client, post.author_id);
    if (account === 'unavailable') throw new Error('text_review_account_fence_unavailable');
    if (account !== 'locked') return false;
    const locked = await readTextReviewSnapshot(client, { contentType: 'post',
      revision, eventType: message.body.eventType, communityAppealsEnabled: Boolean(env.COMMUNITY_APPEAL_RULES_VERSION),
      hashBody: sha256Hex, lock: true, expectedAuthorId: post.author_id,
    });
    if (locked.state !== 'current') return false;
    const lockedPost = locked.content;
    const detectorRun = await client.query<{ id: string }>(
      `INSERT INTO moderation.detector_runs (id, content_type, content_id, provider, model_version, signal, source_event_id)
       VALUES ($1, 'post', $2, $3, $4, $5::jsonb, $6)
       ON CONFLICT DO NOTHING
       RETURNING id`,
      [uuidv7(), revision.contentId, AUTHENTICITY_PROVIDER, modelVersion, signal, revision.sourceEventId],
    );
    if (detectorRun.rowCount !== 1) return false;
    await client.query(
      `UPDATE moderation.cases
          SET state = 'superseded', resolved_at = COALESCE(resolved_at, now())
        WHERE content_type = 'post' AND content_id = $1 AND state = 'open'
          AND source_event_id IS DISTINCT FROM $2`,
      [revision.contentId, revision.sourceEventId],
    );
    await client.query(
      `INSERT INTO content.content_declarations (post_id, declared_creation_mode, public_label, detector_provider, detector_model_version, detector_signal, declaration_conflict, review_required)
       VALUES ($1, $2, 'Under review', $3, $4, $5::jsonb, $6, true)
       ON CONFLICT (post_id) DO UPDATE SET declared_creation_mode = EXCLUDED.declared_creation_mode,
         public_label = EXCLUDED.public_label, detector_provider = EXCLUDED.detector_provider,
         detector_model_version = EXCLUDED.detector_model_version, detector_signal = EXCLUDED.detector_signal,
         declaration_conflict = EXCLUDED.declaration_conflict, review_required = EXCLUDED.review_required, updated_at = now()`,
      [revision.contentId, lockedPost.declared_creation_mode, AUTHENTICITY_PROVIDER, modelVersion, signal, declarationConflict]
    );
    const caseResult = await client.query<{ id: string }>(
      `INSERT INTO moderation.cases (id, content_type, content_id, state, policy_version, source_event_id)
       VALUES ($1, 'post', $2, 'open', $3, $4)
       ON CONFLICT DO NOTHING
       RETURNING id`,
      [uuidv7(), revision.contentId, AUTHENTICITY_POLICY, revision.sourceEventId]
    );
    if (caseResult.rowCount !== 1) throw new Error('post_review_case_conflict');
    const decisionId = uuidv7();
    await client.query(
      `INSERT INTO moderation.decisions (id, case_id, outcome, public_label, policy_version) VALUES ($1, $2, 'queue', 'Under review', $3)`,
      [decisionId, caseResult.rows[0].id, AUTHENTICITY_POLICY]
    );
    await client.query(
      `INSERT INTO trust.provenance_events (id, content_id, author_id, declared_creation_mode, detected_content_class, detector_provider, detector_model_version, policy_version, final_decision, source_event_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'queue', $9)`,
      [uuidv7(), revision.contentId, lockedPost.author_id, lockedPost.declared_creation_mode, detectedContentClass, AUTHENTICITY_PROVIDER, modelVersion, AUTHENTICITY_POLICY, revision.sourceEventId]
    );
    await recordTextReviewDecisionEvidence(client, { evidence: textReviewEvidence, caseId: caseResult.rows[0].id,
      decisionId, detectorRunId: detectorRun.rows[0].id });
    await recordUserActivity(client, {
      id: uuidv7(), userId: lockedPost.author_id, actorUserId: lockedPost.author_id,
      eventType: 'moderation.case_opened', category: 'moderation', source: 'jobs',
      sourceEventId: revision.sourceEventId,
      correlationId: typeof message.body.correlationId === 'string' ? message.body.correlationId : revision.sourceEventId,
      title: 'Post review opened',
      explanation: 'Your post entered the normal publication review process.',
      result: 'pending', reasonCode: 'PUBLIC_POST_REVIEW', policyVersion: AUTHENTICITY_POLICY,
      objectType: 'moderation_case', objectId: caseResult.rows[0].id, reputationEffect: 'withheld',
      appealable: false, retentionClass: 'moderation', metadata: { decisionType: 'queue' },
      createdAt: new Date().toISOString(),
    });
    return true;
  });
  if (!applied || !modelExecuted) return;
  await recordAiEvidence(env, {
    caseId: revision.contentId,
    correlationId: revision.sourceEventId,
    inputHash,
    evidenceBundleHash: textReviewEvidence.evidenceHash,
    provider: AUTHENTICITY_PROVIDER,
    modelId: modelVersion,
    gatewayId: env.AI_GATEWAY_ID ?? null,
    promptTemplateVersion: 'authenticity-evaluation-v1',
    reasoningSchemaVersion: evaluation.schemaVersion,
    toolVersions: { authenticity: 'lythaus-authenticity-v1' },
    policyVersion: AUTHENTICITY_POLICY,
    responseHash,
    latencyMs,
    estimatedUsageUsd: Number(env.COST_AUTHENTICITY_TEXT_ESTIMATE_USD ?? 0.004),
    actualUsageUsd: Number(env.COST_AUTHENTICITY_TEXT_ESTIMATE_USD ?? 0.004),
  }).catch((error) => logEvent({ service: 'lythaus-jobs', event: 'ai_evidence_record_failed', operation: 'moderation_text_scan', error: error instanceof Error ? error.message : 'audit_write_failed' }));
}

async function processCommentModeration(message: QueueMessage, env: Env): Promise<void> {
  const eventId = typeof message.body.eventId === 'string' ? message.body.eventId : message.id;
  const revision = parseContentModerationRevision({ eventId, payload: message.body.payload ?? message.body, contentIdField: 'commentId' });
  const snapshot = await transaction(env.DB_JOBS_FRESH, client => readTextReviewSnapshot(client, {
    contentType: 'comment', revision, eventType: message.body.eventType,
    communityAppealsEnabled: Boolean(env.COMMUNITY_APPEAL_RULES_VERSION), hashBody: sha256Hex,
  }));
  if (snapshot.state !== 'current') return;
  await transaction(env.DB_JOBS_FRESH, async client => {
    const account = await lockActiveTextReviewAuthor(client, snapshot.content.author_id);
    if (account === 'unavailable') throw new Error('text_review_account_fence_unavailable');
    if (account !== 'locked') return;
    const locked = await readTextReviewSnapshot(client, { contentType: 'comment', revision,
      eventType: message.body.eventType, communityAppealsEnabled: Boolean(env.COMMUNITY_APPEAL_RULES_VERSION),
      hashBody: sha256Hex, lock: true, expectedAuthorId: snapshot.content.author_id });
    if (locked.state !== 'current') return;
    const row = locked.content;
    const textReviewEvidence = await createTextReviewEvidence({ contentType: 'comment', revision });
    const detectorRun = await client.query<{ id: string }>(
      `INSERT INTO moderation.detector_runs (id, content_type, content_id, provider, model_version, signal, source_event_id)
       VALUES ($1, 'comment', $2, $3, 'manual-review-v1', $4::jsonb, $5)
       ON CONFLICT DO NOTHING
       RETURNING id`,
      [uuidv7(), revision.contentId, AUTHENTICITY_PROVIDER, JSON.stringify({
        schemaVersion: 'lythaus-authenticity-v1',
        recommendation: 'review',
        reviewRequired: true,
        rationale: 'Comments enter human moderation review before publication.',
        textReviewEvidence,
      }), revision.sourceEventId],
    );
    if (detectorRun.rowCount !== 1) return;
    const claimed = await client.query(
      `INSERT INTO system.audit_events
         (id, actor_id, action, target_type, target_id, reason_code, correlation_id, metadata)
       VALUES ($1, $2, 'moderation.comment.review_requested', 'comment', $3,
               'PUBLIC_COMMENT_REVIEW', $1::uuid::text, '{}'::jsonb)
       ON CONFLICT (id) DO NOTHING
       RETURNING id`,
      [eventId, row.author_id, revision.contentId],
    );
    if (claimed.rowCount !== 1) throw new Error('comment_review_audit_conflict');
    await client.query(
      `UPDATE moderation.cases
          SET state = 'superseded', resolved_at = COALESCE(resolved_at, now())
        WHERE content_type = 'comment' AND content_id = $1 AND state = 'open'
          AND source_event_id IS DISTINCT FROM $2`,
      [revision.contentId, revision.sourceEventId],
    );
    const caseId = uuidv7();
    const caseCreated = await client.query(
      `INSERT INTO moderation.cases (id, content_type, content_id, state, policy_version, source_event_id)
       VALUES ($1, 'comment', $2, 'open', $3, $4)
       ON CONFLICT DO NOTHING
       RETURNING id`,
      [caseId, revision.contentId, AUTHENTICITY_POLICY, revision.sourceEventId],
    );
    if (caseCreated.rowCount !== 1) throw new Error('comment_review_case_conflict');
    const decisionId = uuidv7();
    await client.query(
      `INSERT INTO moderation.decisions (id, case_id, outcome, public_label, policy_version)
       VALUES ($1, $2, 'queue', 'Under review', $3)`,
      [decisionId, caseId, AUTHENTICITY_POLICY],
    );
    await recordTextReviewDecisionEvidence(client, { evidence: textReviewEvidence, caseId,
      decisionId, detectorRunId: detectorRun.rows[0].id });
    await recordUserActivity(client, {
      id: uuidv7(), userId: row.author_id, actorUserId: row.author_id,
      eventType: 'moderation.case_opened', category: 'moderation', source: 'jobs',
      sourceEventId: eventId,
      correlationId: typeof message.body.correlationId === 'string' ? message.body.correlationId : eventId,
      title: 'Comment review opened',
      explanation: 'Your comment entered the normal publication review process.',
      result: 'pending', reasonCode: 'PUBLIC_COMMENT_REVIEW', policyVersion: AUTHENTICITY_POLICY,
      objectType: 'moderation_case', objectId: caseId, reputationEffect: 'withheld',
      appealable: false, retentionClass: 'moderation', metadata: { decisionType: 'queue' },
      createdAt: new Date().toISOString(),
    });
  });
}

async function processMediaUpload(message: QueueMessage, env: Env): Promise<'deferred' | void> {
  if (env.MEDIA_PROCESSING_ENABLED !== 'true') throw new Error('media_processing_disabled');
  const payload = (message.body.payload ?? message.body) as { uploadSessionId?: unknown; objectKey?: unknown };
  const sessionId = typeof payload.uploadSessionId === 'string' ? payload.uploadSessionId : undefined;
  const objectKey = typeof payload.objectKey === 'string' ? payload.objectKey : undefined;
  const eventId = typeof message.body.eventId === 'string' ? message.body.eventId : message.id;
  const correlationId = typeof message.body.correlationId === 'string' ? message.body.correlationId : eventId;
  const quarantine = env.MEDIA_QUARANTINE, approved = env.MEDIA_APPROVED, images = env.IMAGES;
  if (!sessionId || !objectKey) throw new Error('media_processing_not_configured');

  const session = await query<{ user_id: string; content_type: string; expected_bytes: number; checksum_sha256: string; status: string; unexpired: boolean }>(env.DB_JOBS_FRESH,
      `SELECT user_id, content_type, expected_bytes, checksum_sha256, status,
              expires_at > clock_timestamp() AS unexpired FROM media.upload_sessions
        WHERE id = $1 AND object_key = $2 AND purpose = 'standard' FOR UPDATE NOWAIT`,
      [sessionId, objectKey]);
  const row = session.rows[0];
  if (!row) throw new Error('upload_session_not_found');
  const legacyKey = `quarantine/${row.user_id}/${sessionId}`;
  if (objectKey !== legacyKey && objectKey !== legacyKey + '/g1') throw new Error('media_generation_unverified');
  if (objectKey === legacyKey || !env.ERASURE_RECOVERY) {
    const reason = objectKey === legacyKey ? 'legacy_unsealed_source' : 'recovery_binding_unavailable';
    await transaction(env.DB_JOBS_FRESH, async client => {
      await client.query(`INSERT INTO system.consumer_inbox (consumer_name,event_id,event_type,payload)
        VALUES ('media-source-reconciliation',$1,'media.upload.deferred',$2::jsonb)
        ON CONFLICT(consumer_name,event_id) DO NOTHING`,
        [eventId,JSON.stringify({ subjectId:row.user_id, uploadSessionId:sessionId, reason })]);
      await client.query("DELETE FROM system.consumer_inbox WHERE consumer_name='lythaus-jobs' AND event_id=$1 AND state='processing'", [eventId]);
    });
    logEvent({ service: 'lythaus-jobs', event: 'media_upload_deferred', reason });
    return 'deferred';
  }
  if (!quarantine || !approved || !images) throw new Error('media_processing_not_configured');
  const approvedKey = `approved/${row.user_id}/${sessionId}/g1.webp`;
  const derivativeRef = {bucket:'approved' as const, key:approvedKey, subjectId:row.user_id};
  const processGeneration = async () => {
    const readCachedDerivative = async (source: {
      size: number; body: ReadableStream<Uint8Array>; customMetadata?: Record<string, string>;
    }): Promise<StandardDerivative> => {
      const cached = await readStandardDerivative(source, row);
      if (!cached.needsDimensionRevalidation) return cached;
      const info = await images.info(new Response(cached.bytes).body!);
      if (typeof info.width !== 'number' || typeof info.height !== 'number'
        || !validStandardImageDimensions(info.width, info.height)) throw new Error('media_transform_invalid');
      return { ...cached, width: info.width, height: info.height, needsDimensionRevalidation: false };
    };
    if (row.status === 'approved') return 'approved';
    if (row.status === 'rejected') return 'rejected';
    if (row.status === 'expired' || row.status === 'cancelled') return row.status;
    if (row.status !== 'queued') throw new Error('upload_session_not_queued');

    const expireQueued = (): Promise<void> => transaction(env.DB_JOBS_FRESH, async client => {
      const expired = await client.query(`UPDATE media.upload_sessions SET status = 'expired'
        WHERE id = $1 AND user_id = $2 AND object_key = $3 AND status = 'queued' AND purpose = 'standard'
          AND (expires_at <= clock_timestamp() OR EXISTS (
            SELECT 1 FROM identity.users WHERE id = $2 AND (status <> 'active' OR deleted_at IS NOT NULL)
          )) RETURNING id`, [sessionId, row.user_id, objectKey]);
      if (expired.rowCount !== 1) throw new Error('upload_session_expiry_changed');
      const released = await client.query(`UPDATE media.storage_ledger
        SET bytes_reserved = bytes_reserved - $1, last_reconciled_at = now()
        WHERE user_id = $2 AND bytes_reserved >= $1 RETURNING user_id`, [row.expected_bytes, row.user_id]);
      if (released.rowCount !== 1) throw new Error('media_reservation_unavailable');
    });
    const sessionIsUnexpired = async (): Promise<boolean> => {
      const current = await query<{ unexpired: boolean }>(env.DB_JOBS_FRESH,
        `SELECT expires_at > clock_timestamp() AS unexpired FROM media.upload_sessions
          WHERE id = $1 AND user_id = $2 AND object_key = $3 AND status = 'queued' AND purpose = 'standard'`,
        [sessionId, row.user_id, objectKey]);
      return current.rows[0]?.unexpired === true;
    };
    if (row.unexpired !== true) {
      await expireQueued();
      return 'expired';
    }
    const account = await query<{ status: string; deleted_at: string | null }>(env.DB_JOBS_FRESH,
      `SELECT status, deleted_at FROM identity.users WHERE id = $1`, [row.user_id]);
    if (!account.rows[0]) throw new Error('media_subject_unavailable');
    if (account.rows[0].status !== 'active' || account.rows[0].deleted_at !== null) {
      await expireQueued();
      return 'expired';
    }

    const settleRejected = (reasonCode: string): Promise<void> => transaction(env.DB_JOBS_FRESH, async client => {
      const updated = await client.query(`UPDATE media.upload_sessions SET status = 'rejected'
        WHERE id = $1 AND user_id = $2 AND object_key = $3 AND status = 'queued' AND purpose = 'standard' RETURNING id`, [sessionId, row.user_id, objectKey]);
      if (updated.rowCount !== 1) throw new Error('upload_session_rejection_changed');
      const released = await client.query(
        `UPDATE media.storage_ledger SET bytes_reserved = bytes_reserved - $1, bytes_rejected = bytes_rejected + $1, last_reconciled_at = now()
          WHERE user_id = $2 AND bytes_reserved >= $1 RETURNING user_id`, [row.expected_bytes, row.user_id]);
      if (released.rowCount !== 1) throw new Error('media_reservation_unavailable');
      await recordUserActivity(client, {
        id: uuidv7(), userId: row.user_id, eventType: 'content.media_upload_rejected',
        category: 'content', source: 'jobs', sourceEventId: eventId, correlationId,
        title: 'Media upload rejected',
        explanation: 'The uploaded file did not pass required processing checks. Private quarantine cleanup will be retried if needed.',
        result: 'failed', reasonCode, policyVersion: AUTHENTICITY_POLICY,
        objectType: 'upload_session', objectId: sessionId, reputationEffect: 'none', appealable: true,
        retentionClass: 'moderation', metadata: { contentType: row.content_type, moderationState: 'rejected' },
        createdAt: new Date().toISOString(),
      });
    });

    const existing = await findRecoverySource(env.ERASURE_RECOVERY, derivativeRef);
    let derivative: StandardDerivative;
    if (existing) {
      const object = await approved.get(approvedKey);
      if (!object || !('version' in object) || object.version !== existing.version) throw new Error('media_derivative_conflict');
      derivative = await readCachedDerivative(object);
      if (derivative.sha256 !== existing.sha256) throw new Error('media_derivative_conflict');
    } else {
      const source = await quarantine.get(objectKey);
      if (!source) throw new Error('quarantine_object_missing');
      let bytes: Uint8Array;
      try {
        bytes = await verifyStandardUploadBytes(source, row);
      } catch (error) {
        if (!(error instanceof UploadIntegrityError)) throw error;
        await settleRejected(error.message === 'upload_checksum_invalid' ? 'MEDIA_CHECKSUM_INVALID'
          : error.message === 'unsupported_media_type' ? 'MEDIA_SIGNATURE_INVALID' : 'MEDIA_SIZE_MISMATCH');
        return 'rejected';
      }
      const generation = await findRecoverySource(env.ERASURE_RECOVERY, { bucket: 'quarantine', key: objectKey, subjectId: row.user_id });
      if (!generation || !('version' in source) || source.version !== generation.version || generation.sha256 !== row.checksum_sha256) {
        throw new Error('media_source_generation_unverified');
      }
      if (!await sessionIsUnexpired()) {
        await expireQueued();
        return 'expired';
      }
      const sourceInfo = await images.info(new Response(bytes).body!);
      if (!validStandardImageDimensions(sourceInfo.width, sourceInfo.height)) {
        await settleRejected('MEDIA_DIMENSIONS_INVALID');
        return 'rejected';
      }
      const outputOptions = { format: 'image/webp', quality: 85, anim: false } as const;
      const transformed = await (await images.input(new Response(bytes).body!).output(outputOptions)).image();
      let approvedBytes: Uint8Array;
      try {
        approvedBytes = await readBoundedRequestBody({ headers: new Headers(), body: transformed }, Number(row.expected_bytes));
      } catch (error) {
        if (!(error instanceof Error) || error.message !== 'media_size_limit_exceeded') throw error;
        await settleRejected('MEDIA_DERIVATIVE_EXCEEDS_RESERVATION');
        return 'rejected';
      }
      if (detectMediaMime(approvedBytes) !== 'image/webp') throw new Error('media_transform_invalid');
      const derivativeInfo = await images.info(new Response(approvedBytes).body!);
      const derivativeWidth = derivativeInfo.width, derivativeHeight = derivativeInfo.height;
      if (typeof derivativeWidth !== 'number' || typeof derivativeHeight !== 'number'
        || !validStandardImageDimensions(derivativeWidth, derivativeHeight)) throw new Error('media_transform_invalid');
      if (!await sessionIsUnexpired()) {
        await expireQueued();
        return 'expired';
      }
      derivative = { bytes: approvedBytes, sha256: await mediaSha256Hex(approvedBytes),
        width: derivativeWidth, height: derivativeHeight, needsDimensionRevalidation: false };
      await writeRecoverySource(env.ERASURE_RECOVERY, derivativeRef, approvedBytes, 'image/webp', standardDerivativeMetadata(derivative, row));
    }
    return transaction(env.DB_JOBS_FRESH, async client => {
      const locked = await client.query<{status:string}>("SELECT status FROM media.upload_sessions WHERE id=$1 AND object_key=$2 AND user_id=$3 AND purpose='standard' FOR UPDATE", [sessionId,objectKey,row.user_id]);
      if (locked.rows[0]?.status === 'approved') return 'approved';
      if (locked.rows[0]?.status !== 'queued') throw new Error('upload_session_expired_or_changed');
      const account = await client.query<{status:string;deleted_at:string|null}>('SELECT status, deleted_at FROM identity.users WHERE id = $1', [row.user_id]);
      if (account.rows[0]?.status !== 'active' || account.rows[0].deleted_at !== null) throw new Error('media_subject_unavailable');
      const evaluation = manualReviewEvaluation('image', 'not-executed',
        'Image safety and authenticity evidence is unavailable; human review is required. Metadata is not image inference.');
      const { bytes: approvedBytes, sha256, width, height } = derivative;
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO media.objects (id, owner_id, object_key, content_type, byte_size, sha256, state)
         VALUES ($1, $2, $3, 'image/webp', $4, $5, $6) ON CONFLICT (object_key) DO NOTHING RETURNING id`,
        [uuidv7(), row.user_id, approvedKey, approvedBytes.byteLength, sha256, 'review']);
      if (inserted.rowCount !== 1) throw new Error('media_object_conflict');
      const objectId = inserted.rows[0].id;
      await client.query(`INSERT INTO media.ownership (object_id, owner_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [objectId, row.user_id]);
      await client.query(
        `INSERT INTO media.variants (id, object_id, object_key, content_type, byte_size, width, height)
         VALUES ($1, $2, $3, 'image/webp', $4, $5, $6) ON CONFLICT (object_key) DO NOTHING`,
        [uuidv7(), objectId, approvedKey, approvedBytes.byteLength, width, height]);
      await client.query(
        `INSERT INTO media.moderation_results (id, object_id, provider, model_version, signal) VALUES ($1, $2, $3, $4, $5::jsonb)`,
        [uuidv7(), objectId, AUTHENTICITY_PROVIDER, evaluation.modelId, JSON.stringify(evaluation)]);
      const settled = await client.query(
        `UPDATE media.storage_ledger SET bytes_uploaded = bytes_uploaded + $2,
           bytes_approved = bytes_approved + $2, bytes_reserved = bytes_reserved - $3,
           object_count = object_count + 1, last_reconciled_at = now()
         WHERE user_id = $1 AND bytes_reserved >= $3 RETURNING user_id`,
        [row.user_id, approvedBytes.byteLength, row.expected_bytes]);
      if (settled.rowCount !== 1) throw new Error('media_reservation_unavailable');
      const completed = await client.query(`UPDATE media.upload_sessions SET status = 'approved'
        WHERE id = $1 AND user_id = $2 AND object_key = $3 AND status = 'queued' AND purpose = 'standard'
          AND expires_at > clock_timestamp() RETURNING id`, [sessionId, row.user_id, objectKey]);
      if (completed.rowCount !== 1) throw new Error('upload_session_expired_or_changed');
      await recordUserActivity(client, {
        id: uuidv7(), userId: row.user_id, eventType: 'content.media_upload_approved',
        category: 'content', source: 'jobs', sourceEventId: eventId, correlationId,
        title: 'Media upload processed; review pending',
        explanation: 'The uploaded media passed integrity processing and remains private pending safety and authenticity review. Processing does not authorize publication.',
        result: 'pending', policyVersion: AUTHENTICITY_POLICY,
        objectType: 'upload_session', objectId: sessionId, reputationEffect: 'none', appealable: false,
        retentionClass: 'ordinary', metadata: { contentType: 'image/webp', moderationState: 'under_review' },
        createdAt: new Date().toISOString(),
      });
      return 'approved';
    });
  };
  const leaseId = uuidv7();
  const claim = await query(env.DB_JOBS_FRESH,
    `INSERT INTO system.consumer_inbox (consumer_name, event_id, event_type, payload)
     VALUES ('media-upload-generation', $1, 'media.derivative', $2::jsonb)
     ON CONFLICT (consumer_name, event_id) DO UPDATE
       SET payload=EXCLUDED.payload, claimed_at=clock_timestamp()
       WHERE system.consumer_inbox.claimed_at < clock_timestamp()-interval '5 minutes'`,
    [sessionId, JSON.stringify({ leaseId, subjectId: row.user_id })]);
  if (claim.rowCount !== 1) throw new Error('media_generation_already_claimed');
  try {
    const finalState = await processGeneration();
    await deleteUnheldObject(env, 'quarantine', row.user_id, objectKey);
    if (finalState === 'rejected' || finalState === 'expired' || finalState === 'cancelled') {
      await deleteUnheldObject(env, 'approved', row.user_id, approvedKey);
    }
  } finally {
    await query(env.DB_JOBS_FRESH,
      `DELETE FROM system.consumer_inbox WHERE consumer_name='media-upload-generation'
        AND event_id=$1 AND payload->>'leaseId'=$2`, [sessionId, leaseId]);
  }
}

async function processProfileModeration(message: QueueMessage, env: Env): Promise<void> {
  const eventId = typeof message.body.eventId === 'string' ? message.body.eventId : message.id;
  const revision = parseProfileModerationRevision({ eventId, payload: message.body.payload ?? message.body });
  const profile = await query<{
    user_id: string;
    display_name: string;
    bio: string | null;
    moderation_source_event_id: string | null;
    moderation_state: string;
    user_status: string;
  }>(env.DB_JOBS_FRESH,
    `SELECT profile.user_id, user_record.display_name, profile.bio,
            profile.moderation_source_event_id, profile.moderation_state,
            user_record.status AS user_status
       FROM social.profiles profile
       JOIN identity.users user_record ON user_record.id = profile.user_id
      WHERE profile.user_id = $1`,
    [revision.userId],
  );
  const current = profile.rows[0];
  if (!isCurrentProfileModerationRevision({
    revision,
    canonical: current ? {
      userId: current.user_id,
      sourceEventId: current.moderation_source_event_id,
      moderationState: current.moderation_state,
      userStatus: current.user_status,
    } : undefined,
  })) return;
  const prior = await query(env.DB_JOBS_FRESH,
    `SELECT 1 FROM moderation.detector_runs WHERE provider = $1 AND source_event_id = $2 LIMIT 1`,
    [AUTHENTICITY_PROVIDER, revision.sourceEventId]);
  if (prior.rowCount !== 0) return;
  const content = JSON.stringify({
    displayName: current.display_name,
    bio: current.bio,
  });
  const { evaluation, modelExecuted, latencyMs } = await runAuthenticityEvaluation(env, {
    kind: 'profile', content, contentId: revision.userId,
  });
  const inputHash = await sha256Hex(content);
  if (modelExecuted) await recordAiEvidence(env, {
    caseId: revision.userId,
    correlationId: revision.sourceEventId,
    inputHash,
    evidenceBundleHash: await sha256Hex(`${inputHash}:${evaluation.modelId}:${AUTHENTICITY_POLICY}`),
    provider: AUTHENTICITY_PROVIDER,
    modelId: evaluation.modelId,
    gatewayId: env.AI_GATEWAY_ID ?? null,
    promptTemplateVersion: 'authenticity-evaluation-v1',
    reasoningSchemaVersion: evaluation.schemaVersion,
    toolVersions: { authenticity: 'lythaus-authenticity-v1' },
    policyVersion: AUTHENTICITY_POLICY,
    responseHash: await sha256Hex(JSON.stringify(evaluation)),
    latencyMs,
    estimatedUsageUsd: Number(env.COST_AUTHENTICITY_TEXT_ESTIMATE_USD ?? 0.004),
    actualUsageUsd: Number(env.COST_AUTHENTICITY_TEXT_ESTIMATE_USD ?? 0.004),
  }).catch((error) => logEvent({ service: 'lythaus-jobs', event: 'ai_evidence_record_failed', operation: 'moderation_profile_scan', error: error instanceof Error ? error.message : 'audit_write_failed' }));
  await transaction(env.DB_JOBS_FRESH, async (client) => {
    const locked = await client.query<{
      user_id: string;
      display_name: string;
      bio: string | null;
      moderation_source_event_id: string | null;
      moderation_state: string;
      user_status: string;
    }>(
      `SELECT profile.user_id, user_record.display_name, profile.bio,
              profile.moderation_source_event_id, profile.moderation_state,
              user_record.status AS user_status
         FROM social.profiles profile
         JOIN identity.users user_record ON user_record.id = profile.user_id
        WHERE profile.user_id = $1
        FOR UPDATE`,
      [revision.userId],
    );
    const lockedProfile = locked.rows[0];
    if (!isCurrentProfileModerationRevision({
      revision,
      canonical: lockedProfile ? {
        userId: lockedProfile.user_id,
        sourceEventId: lockedProfile.moderation_source_event_id,
        moderationState: lockedProfile.moderation_state,
        userStatus: lockedProfile.user_status,
      } : undefined,
    })) return;
    const lockedContent = JSON.stringify({ displayName: lockedProfile.display_name, bio: lockedProfile.bio });
    if (lockedContent !== content) return;
    const detectorRun = await client.query(
      `INSERT INTO moderation.detector_runs (id, content_type, content_id, provider, model_version, signal, source_event_id)
       VALUES ($1, 'profile', $2, $3, $4, $5::jsonb, $6)
       ON CONFLICT DO NOTHING
       RETURNING id`,
      [uuidv7(), revision.userId, AUTHENTICITY_PROVIDER, evaluation.modelId, JSON.stringify(evaluation), revision.sourceEventId],
    );
    if (detectorRun.rowCount !== 1) return;
    await client.query(
      `UPDATE moderation.cases
          SET state = 'superseded', resolved_at = COALESCE(resolved_at, now())
        WHERE content_type = 'profile' AND content_id = $1 AND state = 'open'
          AND source_event_id IS DISTINCT FROM $2`,
      [revision.userId, revision.sourceEventId],
    );
    const caseResult = await client.query<{ id: string }>(
      `INSERT INTO moderation.cases (id, content_type, content_id, state, policy_version, source_event_id)
       VALUES ($1, 'profile', $2, 'open', $3, $4)
       ON CONFLICT DO NOTHING
       RETURNING id`,
      [uuidv7(), revision.userId, AUTHENTICITY_POLICY, revision.sourceEventId]);
    if (caseResult.rowCount !== 1) return;
    await client.query(
      `INSERT INTO moderation.decisions (id, case_id, outcome, public_label, policy_version)
       VALUES ($1, $2, 'queue', 'Under review', $3)`,
      [uuidv7(), caseResult.rows[0].id, AUTHENTICITY_POLICY]);
    await recordUserActivity(client, {
      id: uuidv7(), userId: revision.userId, actorUserId: revision.userId,
      eventType: 'moderation.case_opened', category: 'moderation', source: 'jobs',
      sourceEventId: revision.sourceEventId,
      correlationId: typeof message.body.correlationId === 'string' ? message.body.correlationId : revision.sourceEventId,
      title: 'Profile review opened',
      explanation: 'Your updated public profile entered the normal publication review process.',
      result: 'pending', reasonCode: 'PUBLIC_PROFILE_REVIEW', policyVersion: AUTHENTICITY_POLICY,
      objectType: 'moderation_case', objectId: caseResult.rows[0].id, reputationEffect: 'withheld',
      appealable: false, retentionClass: 'moderation', metadata: { decisionType: 'queue' },
      createdAt: new Date().toISOString(),
    });
  });
}

async function supersedeDeletedContentCases(message: QueueMessage, env: Env, contentType: 'post' | 'comment'): Promise<void> {
  const payload = message.body.payload ?? message.body;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return;
  const contentId = (payload as Record<string, unknown>)[contentType === 'post' ? 'postId' : 'commentId'];
  if (typeof contentId !== 'string' || !contentId) return;
  const table = contentType === 'post' ? 'content.posts' : 'content.comments';
  const current = await query<{ id: string }>(env.DB_JOBS_FRESH,
    `SELECT id FROM ${table} WHERE id = $1 AND deleted_at IS NOT NULL`, [contentId]);
  if (current.rowCount === 0) return;
  await query(env.DB_JOBS_FRESH,
    `UPDATE moderation.cases
        SET state = 'superseded', resolved_at = COALESCE(resolved_at, now())
      WHERE content_type = $1 AND content_id = $2 AND state = 'open'`,
    [contentType, contentId]);
}

async function replaceRecusedAppealReviewer(message: QueueMessage, env: Env): Promise<void> {
  if (!env.APPEAL_ASSIGNMENT_SECRET || env.APPEAL_ASSIGNMENT_SECRET.length < 32) {
    throw new Error('appeal_assignment_secret_not_configured');
  }
  const payload = (message.body.payload ?? message.body) as { appealId?: unknown; assignmentId?: unknown };
  const appealId = typeof payload.appealId === 'string' ? payload.appealId : undefined;
  const assignmentId = typeof payload.assignmentId === 'string' ? payload.assignmentId : undefined;
  if (!appealId || !assignmentId) throw new Error('appeal_recusal_event_invalid');
  await transaction(env.DB_JOBS_FRESH, async (client) => {
    const recused = await client.query<{ assignment_ordinal: number; appellant_id: string; case_id: string; risk_class: string }>(
      `SELECT assignment.assignment_ordinal, appeal.appellant_id, appeal.case_id, appeal.risk_class
         FROM moderation.appeal_assignments assignment
         JOIN moderation.appeals appeal ON appeal.id = assignment.appeal_id
        WHERE assignment.id = $1 AND assignment.appeal_id = $2 AND assignment.state = 'recused'
          AND appeal.state = 'open' AND appeal.expires_at > now()
        FOR UPDATE OF assignment, appeal`,
      [assignmentId, appealId],
    );
    const appeal = recused.rows[0];
    if (!appeal) return;
    const replacement = await client.query<{ user_id: string; current_level: number; random_rank_hash: string }>(
      `SELECT qualification.user_id,
              COALESCE(profile.current_level, 0)::integer AS current_level,
              encode(digest($1 || ':' || $4 || ':' || qualification.user_id::text, 'sha256'), 'hex') AS random_rank_hash
         FROM moderation.reviewer_qualifications qualification
         JOIN identity.users reviewer ON reviewer.id = qualification.user_id AND reviewer.status = 'active'
         LEFT JOIN trust.reputation_profiles profile ON profile.user_id = qualification.user_id
        WHERE qualification.state = 'trained'
          AND qualification.user_id <> $3
          AND COALESCE(profile.status, 'active') = 'active'
          AND NOT EXISTS (SELECT 1 FROM moderation.appeal_assignments prior WHERE prior.appeal_id = $1 AND prior.reviewer_id = qualification.user_id)
          AND NOT EXISTS (SELECT 1 FROM moderation.decisions decision WHERE decision.case_id = $2 AND decision.decided_by = qualification.user_id)
          AND NOT EXISTS (
            SELECT 1 FROM social.blocks block
             WHERE (block.blocker_id = qualification.user_id AND block.blocked_id = $3)
                OR (block.blocker_id = $3 AND block.blocked_id = qualification.user_id)
          )
          AND NOT EXISTS (
            SELECT 1 FROM social.follows follow
             WHERE (follow.follower_id = qualification.user_id AND follow.followed_id = $3)
                OR (follow.follower_id = $3 AND follow.followed_id = qualification.user_id)
          )
        ORDER BY random_rank_hash
        LIMIT 1`,
      [appealId, appeal.case_id, appeal.appellant_id, env.APPEAL_ASSIGNMENT_SECRET],
    );
    const candidate = replacement.rows[0];
    if (!candidate) throw new Error('appeal_reviewer_pool_insufficient');
    const weighted = await client.query(
      `SELECT 1 FROM moderation.appeal_assignments
        WHERE appeal_id = $1 AND vote_weight_snapshot = 2 AND state IN ('assigned', 'voted') LIMIT 1`,
      [appealId],
    );
    const { level, voteWeight } = reviewerReplacementPlan(candidate.current_level, weighted.rowCount !== 0);
    const replacementId = uuidv7();
    await client.query(
      `INSERT INTO moderation.appeal_assignments
         (id, appeal_id, reviewer_id, assignment_ordinal, level_snapshot, qualification_snapshot,
          vote_weight_snapshot, conflict_checked, random_rank_hash, policy_version)
       VALUES ($1, $2, $3, $4, $5, 'trained', $6, true, $7, $8)`,
      [replacementId, appealId, candidate.user_id, appeal.assignment_ordinal, level, voteWeight,
        candidate.random_rank_hash, APPEAL_POLICY.version],
    );
    const activity = await recordUserActivity(client, {
      id: uuidv7(), userId: candidate.user_id,
      eventType: 'appeals.reviewer_assignment_changed', category: 'appeals', source: 'jobs',
      sourceEventId: replacementId, correlationId: appealId,
      title: 'Appeal review assigned',
      explanation: 'You were independently selected as a replacement reviewer for a time-limited appeal.',
      result: 'pending', policyVersion: APPEAL_POLICY.version,
      objectType: 'appeal', objectId: appealId, reputationEffect: 'none', appealable: false,
      retentionClass: 'moderation', metadata: { appealState: 'assigned', riskClass: appeal.risk_class },
      createdAt: new Date().toISOString(),
    });
    await insertPreferenceAwareNotification(client, {
      recipientId: candidate.user_id,
      notificationType: 'appeals.reviewer_assigned',
      entityId: appealId,
      sourceEventId: replacementId,
      policyVersion: APPEAL_POLICY.version,
      preferenceClass: 'moderation',
      activityEventId: activity.id,
    });
  });
}

async function processAppealVoteLocked(message: QueueMessage, env: Env, eventId: string): Promise<void> {
  await transaction(env.DB_JOBS_FRESH, async (client) => {
    const source = await canonicalOutboxEvent(client, eventId, 'moderation.appeal.vote_locked');
    const appealId = stringValue(source.payload.appealId);
    if (!appealId) throw new Error('appeal_vote_event_invalid');
    const appealResult = await client.query<{ appellant_id: string; risk_class: string; state: string }>(
      `SELECT appellant_id, risk_class, state FROM moderation.appeals WHERE id = $1 FOR UPDATE`,
      [appealId],
    );
    const appeal = appealResult.rows[0];
    if (!appeal || appeal.state !== 'open') return;
    if (appeal.risk_class !== 'standard' && appeal.risk_class !== 'high') throw new Error('appeal_risk_class_invalid');
    const voteResult = await client.query<{
      reviewer_id: string;
      decision: string;
      qualification_snapshot: string;
      level_snapshot: number;
      vote_weight_snapshot: number;
      assignment_state: string;
      conflict_checked: boolean;
      current_qualification_state: string | null;
    }>(
      `SELECT vote.reviewer_id, vote.decision, vote.qualification_snapshot, vote.level_snapshot,
              vote.vote_weight_snapshot, assignment.state AS assignment_state,
              assignment.conflict_checked, qualification.state AS current_qualification_state
         FROM moderation.appeal_review_votes vote
         JOIN moderation.appeal_assignments assignment ON assignment.id = vote.assignment_id
         LEFT JOIN moderation.reviewer_qualifications qualification ON qualification.user_id = vote.reviewer_id
        WHERE vote.appeal_id = $1 AND assignment.appeal_id = $1`,
      [appealId],
    );
    const votes: AppealVote[] = voteResult.rows.map((row) => lockedAppealVote({
      reviewerId: row.reviewer_id,
      decision: row.decision,
      qualificationSnapshot: row.qualification_snapshot,
      levelSnapshot: row.level_snapshot,
      voteWeightSnapshot: row.vote_weight_snapshot,
      assignmentState: row.assignment_state,
      conflictChecked: row.conflict_checked,
      currentQualificationState: row.current_qualification_state,
    }));
    const riskClass = appeal.risk_class as AppealRiskClass;
    const evaluation = evaluateAppeal(votes, [], riskClass);
    const prior = await client.query<{ reviewer_panel_decision: string | null; state: string }>(
      `SELECT reviewer_panel_decision, state FROM moderation.appeal_outcomes WHERE appeal_id = $1 FOR UPDATE`,
      [appealId],
    );
    await client.query(
      `INSERT INTO moderation.appeal_outcomes
         (appeal_id, risk_class, reviewer_panel_decision, final_decision, completed_reviewers,
          total_weight, overturn_weight, uphold_weight, winning_share, required_adjudicators,
          state, policy_version, evaluated_at, resolved_at)
       VALUES ($1, $2, $3, NULL, $4, $5, $6, $7, $8, $9, $10, $11, now(), NULL)
       ON CONFLICT (appeal_id) DO UPDATE SET
         risk_class = EXCLUDED.risk_class,
         reviewer_panel_decision = EXCLUDED.reviewer_panel_decision,
         final_decision = NULL,
         completed_reviewers = EXCLUDED.completed_reviewers,
         total_weight = EXCLUDED.total_weight,
         overturn_weight = EXCLUDED.overturn_weight,
         uphold_weight = EXCLUDED.uphold_weight,
         winning_share = EXCLUDED.winning_share,
         required_adjudicators = EXCLUDED.required_adjudicators,
         state = EXCLUDED.state,
         policy_version = EXCLUDED.policy_version,
         evaluated_at = EXCLUDED.evaluated_at,
         resolved_at = NULL`,
      [
        appealId,
        riskClass,
        evaluation.reviewerPanelDecision,
        evaluation.completedReviewers,
        evaluation.totalWeight,
        evaluation.overturnWeight,
        evaluation.upholdWeight,
        evaluation.winningShare,
        evaluation.requiredAdjudicators,
        evaluation.status,
        evaluation.policyVersion,
      ],
    );
    if (!evaluation.reviewerPanelDecision || prior.rows[0]?.reviewer_panel_decision === evaluation.reviewerPanelDecision) return;
    const reviewerPanelActivity = await recordUserActivity(client, {
      id: uuidv7(),
      userId: appeal.appellant_id,
      eventType: 'appeals.reviewer_panel_result_reached',
      category: 'appeals',
      source: 'jobs',
      sourceEventId: appealId,
      correlationId: stringValue(message.body.correlationId) ?? appealId,
      title: 'Appeal reviewer panel completed',
      explanation: 'The complete independent reviewer quorum reached the required weighted majority and awaits professional adjudication.',
      result: 'pending',
      policyVersion: evaluation.policyVersion,
      objectType: 'appeal',
      objectId: appealId,
      reputationEffect: 'none',
      appealable: false,
      retentionClass: 'moderation',
      metadata: { appealState: evaluation.status, riskClass, outcome: evaluation.reviewerPanelDecision },
      createdAt: new Date().toISOString(),
    });
    await insertPreferenceAwareNotification(client, {
      recipientId: appeal.appellant_id,
      notificationType: 'appeals.reviewer_panel_result_reached',
      entityId: appealId,
      sourceEventId: appealId,
      policyVersion: evaluation.policyVersion,
      preferenceClass: 'moderation',
      activityEventId: reviewerPanelActivity.id,
    });
    const adjudicators = await client.query<{ user_id: string }>(
      `SELECT membership.user_id
         FROM identity.admin_memberships membership
         JOIN identity.users adjudicator ON adjudicator.id = membership.user_id AND adjudicator.status = 'active'
         JOIN moderation.reviewer_qualifications qualification
           ON qualification.user_id = membership.user_id AND qualification.state = 'trained'
        WHERE membership.active = true AND membership.role = 'editorial'
          AND membership.user_id <> $2
          AND NOT EXISTS (
            SELECT 1 FROM moderation.appeal_assignments assignment
             WHERE assignment.appeal_id = $1 AND assignment.reviewer_id = membership.user_id
               AND assignment.state NOT IN ('recused', 'replaced', 'expired')
          )
          AND NOT EXISTS (
            SELECT 1 FROM social.blocks block
             WHERE (block.blocker_id = membership.user_id AND block.blocked_id = $2)
                OR (block.blocker_id = $2 AND block.blocked_id = membership.user_id)
          )
          AND NOT EXISTS (
            SELECT 1 FROM social.follows follow
             WHERE (follow.follower_id = membership.user_id AND follow.followed_id = $2)
                OR (follow.follower_id = $2 AND follow.followed_id = membership.user_id)
          )
        ORDER BY membership.user_id`,
      [appealId, appeal.appellant_id],
    );
    for (const adjudicator of adjudicators.rows) {
      const activity = await recordUserActivity(client, {
        id: uuidv7(),
        userId: adjudicator.user_id,
        eventType: 'appeals.adjudication_requested',
        category: 'appeals',
        source: 'jobs',
        sourceEventId: eventId,
        correlationId: appealId,
        title: 'Appeal adjudication requested',
        explanation: `A completed reviewer-panel appeal requires ${evaluation.requiredAdjudicators === 2 ? 'two independent adjudicator confirmations' : 'an adjudicator confirmation'}.`,
        result: 'pending',
        policyVersion: evaluation.policyVersion,
        objectType: 'appeal',
        objectId: appealId,
        reputationEffect: 'none',
        appealable: false,
        retentionClass: 'moderation',
        metadata: { appealState: evaluation.status, riskClass, outcome: evaluation.reviewerPanelDecision },
        createdAt: new Date().toISOString(),
      });
      await insertPreferenceAwareNotification(client, {
        recipientId: adjudicator.user_id,
        notificationType: 'appeals.adjudication_required',
        entityId: appealId,
        sourceEventId: eventId,
        policyVersion: evaluation.policyVersion,
        preferenceClass: 'moderation',
        activityEventId: activity.id,
      });
    }
  });
}

async function processMessage(message: QueueMessage, env: Env): Promise<void> {
  const eventId = message.body.eventId ?? message.id;
  const eventType = message.body.eventType ?? 'unknown';
  if (env.CLEAN_CUTOVER_QUEUE_ADMISSION !== undefined) {
    if (env.CLEAN_CUTOVER_QUEUE_ADMISSION !== 'destination-outbox') throw new Error('queue_admission_configuration_invalid');
    const owned = await query(env.DB_JOBS_FRESH,
      `SELECT 1 FROM system.outbox_events
        WHERE id=$1 AND event_type=$2 AND jsonb_build_object(
          'eventId',id,'eventType',event_type,'actorId',actor_id,'correlationId',correlation_id,'payload',payload
        )=$3::jsonb`,
      [eventId,eventType,JSON.stringify(message.body)]);
    if (owned.rowCount !== 1) {
      logEvent({service: 'lythaus-jobs', event: 'cutover_source_work_unmatched', channel: 'outbox'});
      message.retry();
      return;
    }
  }
  const claimed = await query(env.DB_JOBS_FRESH,
    `INSERT INTO system.consumer_inbox (consumer_name, event_id, event_type, payload)
     VALUES ('lythaus-jobs', $1, $2, $3::jsonb)
     ON CONFLICT (consumer_name, event_id) DO NOTHING`,
    [eventId, eventType, JSON.stringify(message.body)]);
  if (claimed.rowCount === 0) {
    const existing = await query<{ state: 'processing' | 'completed'; claimed_at: string }>(env.DB_JOBS_FRESH,
      `SELECT state, claimed_at FROM system.consumer_inbox WHERE consumer_name = 'lythaus-jobs' AND event_id = $1`, [eventId]);
    const row = existing.rows[0];
    if (!row || row.state === 'completed') {
      message.ack();
      return;
    }
    const reclaimed = await query(env.DB_JOBS_FRESH,
      `UPDATE system.consumer_inbox
          SET claimed_at = now(), payload = $2::jsonb, event_type = $3
        WHERE consumer_name = 'lythaus-jobs' AND event_id = $1 AND state = 'processing'
          AND claimed_at < now() - interval '5 minutes'`,
      [eventId, JSON.stringify(message.body), eventType]);
    if (reclaimed.rowCount === 0) {
      message.retry();
      return;
    }
  }
  try {
    if (eventType === 'content.post.created' || eventType === 'content.post.updated') await processPostModeration(message, env);
    if (eventType === 'trust.monthly_assessment.requested') {
      const assessment = await processMonthlyReputationAssessment(env, eventId);
      if (assessment === null) {
        await deferMonthlyReputationAssessment(env, eventId);
        message.ack();
        return;
      }
    }
    if (eventType === 'moderation.authenticity_beta.requested') await processBetaEvent(env, eventId, message.body.payload);
    if (eventType === 'moderation.authenticity_alpha.requested') await processAlphaEvent(env, eventId, message.body.payload);
    if (eventType === 'content.profile.updated') await processProfileModeration(message, env);
    if (eventType === 'content.comment.created' || eventType === 'content.comment.updated') {
      await processCommentModeration(message, env);
    }
    if (eventType === 'content.post.deleted') await supersedeDeletedContentCases(message, env, 'post');
    if (eventType === 'content.comment.deleted') await supersedeDeletedContentCases(message, env, 'comment');
    if (eventType === 'media.upload.finalised') {
      if (await processMediaUpload(message, env) === 'deferred') {
        message.ack();
        return;
      }
      await query(env.DB_JOBS_FRESH, "DELETE FROM system.consumer_inbox WHERE consumer_name='media-source-reconciliation' AND event_id=$1", [eventId]);
    }
    if (eventType === 'privacy.request.created') {
      const payload = await resolvePrivacyRequestPayload(env, message, eventId);
      await query(env.DB_PRIVACY_FRESH,
        `INSERT INTO privacy.requests (id, subject_id, request_type)
         VALUES ($1, $2, $3)
         ON CONFLICT (id) DO NOTHING`, [payload.requestId, payload.subjectId, payload.requestType]);
      const persisted = await query<{ id: string }>(env.DB_PRIVACY_FRESH,
        `SELECT id FROM privacy.requests WHERE id = $1 AND subject_id = $2 AND request_type = $3`,
        [payload.requestId, payload.subjectId, payload.requestType]);
      if (persisted.rowCount !== 1) throw new Error('privacy_request_mismatch');
      await query(env.DB_PRIVACY_FRESH,
        `INSERT INTO privacy.request_events (id, request_id, event_type, metadata)
         VALUES ($1, $2, 'received', $3::jsonb)
         ON CONFLICT (id) DO NOTHING`, [eventId, payload.requestId, JSON.stringify({ eventId })]);
      const lifecycle = privacyRequestLifecyclePlan(payload.requestType);
      if (lifecycle.workflow === 'delete' && env.ACCOUNT_DELETE) {
        await ensureWorkflowCreate(env.ACCOUNT_DELETE, `privacy-delete-${payload.requestId}`, { subjectId: payload.subjectId, requestId: payload.requestId });
      }
      if (lifecycle.workflow === 'export' && env.ACCOUNT_EXPORT) {
        await ensureWorkflowCreate(env.ACCOUNT_EXPORT, `privacy-export-${payload.requestId}`, { subjectId: payload.subjectId, requestId: payload.requestId });
      }
    }
    if (eventType === 'moderation.appeal.created' && env.APPEAL_LIFECYCLE) {
      const payload = (message.body.payload ?? {}) as { appealId?: string };
      if (typeof payload.appealId !== 'string') throw new Error('appeal_event_invalid');
      await ensureWorkflowCreate(env.APPEAL_LIFECYCLE, `appeal-${payload.appealId}`, { appealId: payload.appealId });
    }
    if (eventType === 'moderation.appeal.reviewer_recused') {
      await replaceRecusedAppealReviewer(message, env);
    }
    if (eventType === 'moderation.appeal.vote_locked') {
      await processAppealVoteLocked(message, env, eventId);
    }
    await processReputationSource(message, env, eventId, eventType);
    if (eventType === 'moderation.appeal.resolved') {
      await processAppealReputationResolution(message, env, eventId);
    }
    if (eventType === 'identity.account.status_changed') {
      await processAccountStandingRefresh(message, env, eventId);
    }
    await processNotificationSource(message, env, eventId, eventType);
    if ((MONTHLY_EARNING_SOURCE_EVENTS as readonly string[]).includes(eventType)) await processMonthlyEarningEvent(env, eventId);
    if (eventType === 'moderation.community_appeal.resolved') await processMonthlyPeerParticipation(env, eventId);
    if (eventType === 'trust.monthly_assessment.recorded' || eventType === 'trust.monthly_reward_snapshot.correction_approved')
      await processMonthlyRewardSnapshotEvent(env,eventId,eventType);
    await query(env.DB_JOBS_FRESH,
      `UPDATE system.consumer_inbox SET state = 'completed', processed_at = now() WHERE consumer_name = 'lythaus-jobs' AND event_id = $1`,
      [eventId]
    );
    logEvent({ service: 'lythaus-jobs', eventId, eventType });
    message.ack();
  } catch (error) {
    // Release the claim so Queue retry can safely reprocess a failed event.
    await query(env.DB_JOBS_FRESH,
      `DELETE FROM system.consumer_inbox WHERE consumer_name = 'lythaus-jobs' AND event_id = $1`,
      [eventId]
    ).catch(() => undefined);
    throw error;
  }
}

function queueForEvent(eventType: string, env: Env): Queue | undefined {
  const route = queueRouteForEvent(eventType);
  if (route === 'moderation') return env.MODERATION_QUEUE;
  if (route === 'feed') return env.FEED_QUEUE;
  if (route === 'notifications') return env.NOTIFICATIONS_QUEUE;
  if (route === 'media') return env.MEDIA_QUEUE;
  if (route === 'privacy') return env.PRIVACY_QUEUE;
  return env.AUDIT_QUEUE;
}

async function relayOutbox(env: Env): Promise<void> {
  const pending = await transaction(env.DB_JOBS_FRESH, async (client) => client.query<{ id: string; event_type: string; payload: unknown; actor_id: string | null; correlation_id: string | null }>(
    `WITH claimable AS (
       SELECT id
         FROM system.outbox_events
        WHERE dispatched_at IS NULL
          AND (event_type <> 'trust.monthly_assessment.requested'
            OR last_error_code IS DISTINCT FROM 'monthly_reputation_shadow_paused')
          AND (attempted_at IS NULL OR attempted_at < now() - interval '5 minutes')
        ORDER BY created_at
        LIMIT 50
        FOR UPDATE SKIP LOCKED
     )
     UPDATE system.outbox_events AS event
        SET attempted_at = now(),
            attempt_count = event.attempt_count + 1,
            last_error_code = NULL
       FROM claimable
      WHERE event.id = claimable.id
     RETURNING event.id, event.event_type, event.payload, event.actor_id, event.correlation_id`,
  ));
  for (const event of pending.rows) {
    const queue = queueForEvent(event.event_type, env);
    if (!queue) {
      await query(env.DB_JOBS_FRESH,
        `UPDATE system.outbox_events SET last_error_code = 'queue_not_configured' WHERE id = $1 AND dispatched_at IS NULL`,
        [event.id],
      );
      continue;
    }
    try {
      await queue.send({
        eventId: event.id,
        eventType: event.event_type,
        actorId: event.actor_id,
        correlationId: event.correlation_id,
        payload: event.payload,
      });
      await query(env.DB_JOBS_FRESH,
        `UPDATE system.outbox_events SET dispatched_at = now() WHERE id = $1 AND dispatched_at IS NULL`,
        [event.id],
      );
    } catch (error) {
      const errorCode = error instanceof Error ? error.message.slice(0, 160) : 'queue_send_failed';
      await query(env.DB_JOBS_FRESH,
        `UPDATE system.outbox_events
            SET attempted_at = NULL, last_error_code = $2
          WHERE id = $1 AND dispatched_at IS NULL`,
        [event.id, errorCode],
      ).catch(() => undefined);
      throw error;
    }
  }
}

interface AdminOutcomeNotification {
  source_event_id: string;
  recipient_id: string;
  notification_type: string;
  entity_id: string;
  policy_version: string;
}

async function deliverAdminOutcomeNotifications(env: Env): Promise<void> {
  const [moderation, appeals] = await Promise.all([
    query<AdminOutcomeNotification>(env.DB_JOBS_FRESH,
      `WITH candidates AS (
         SELECT audit.id AS source_event_id,
                CASE c.content_type
                  WHEN 'post' THEN p.author_id
                  WHEN 'comment' THEN cm.author_id
                  WHEN 'profile' THEN c.content_id
                  ELSE NULL
                END AS recipient_id,
                'moderation.decision_applied'::text AS notification_type,
                c.id AS entity_id,
                c.policy_version
           FROM system.audit_events audit
           JOIN moderation.cases c ON c.id = audit.target_id
           LEFT JOIN content.posts p ON c.content_type = 'post' AND p.id = c.content_id
           LEFT JOIN content.comments cm ON c.content_type = 'comment' AND cm.id = c.content_id
          WHERE audit.action = 'moderation.decision' AND audit.target_type = 'moderation_case'
       )
       SELECT candidate.*
         FROM candidates candidate
        WHERE candidate.recipient_id IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM feed.notifications n
             WHERE n.recipient_id = candidate.recipient_id
               AND n.notification_type = candidate.notification_type
               AND n.source_event_id = candidate.source_event_id
          )
        ORDER BY candidate.source_event_id
        LIMIT 50`,
    ),
    query<AdminOutcomeNotification>(env.DB_JOBS_FRESH,
      `SELECT audit.id AS source_event_id, a.appellant_id AS recipient_id,
              'appeals.appeal_resolved'::text AS notification_type,
              a.id AS entity_id, a.policy_version
         FROM system.audit_events audit
         JOIN moderation.appeals a ON a.id = audit.target_id
        WHERE audit.action = 'moderation.appeal.outcome_applied' AND audit.target_type = 'appeal'
          AND NOT EXISTS (
            SELECT 1 FROM feed.notifications n
             WHERE n.recipient_id = a.appellant_id
               AND n.notification_type = 'appeals.appeal_resolved'
               AND n.source_event_id = audit.id
          )
        ORDER BY audit.created_at
        LIMIT 50`,
    ),
  ]);
  for (const notification of [...moderation.rows, ...appeals.rows]) {
    await transaction(env.DB_JOBS_FRESH, (client) => insertPreferenceAwareNotification(client, {
      recipientId: notification.recipient_id,
      notificationType: notification.notification_type,
      entityId: notification.entity_id,
      sourceEventId: notification.source_event_id,
      policyVersion: notification.policy_version,
      preferenceClass: 'moderation',
    }));
  }
}

const STANDARD_MEDIA_CLEANUP_BATCH_SIZE = 100;

export async function reconcileExpiredStandardMediaSessions(env: Env): Promise<void> {
  const due = await query<{ id: string; user_id: string }>(env.DB_JOBS_FRESH,
    `SELECT id, user_id FROM media.upload_sessions
      WHERE purpose = 'standard' AND (
        (status IN ('pending', 'queued') AND expires_at <= clock_timestamp()) OR
        ($2::boolean AND status IN ('approved', 'rejected', 'expired', 'cancelled')
          AND quarantine_deleted_at IS NULL
          AND expires_at <= clock_timestamp() - interval '15 minutes')
      )
      ORDER BY expires_at, id LIMIT $1`, [STANDARD_MEDIA_CLEANUP_BATCH_SIZE, Boolean(env.ERASURE_RECOVERY)]);
  for (const candidate of due.rows) {
    try {
      const cleanup = await transaction<{ quarantineKey: string; orphanDerivativeKey: string | null } | null>(env.DB_JOBS_FRESH, async client => {
        const selected = await client.query<{
          object_key: string; expected_bytes: number; status: string; expired: boolean;
          cleanup_due: boolean; cleanup_pending: boolean;
        }>(
          `SELECT object_key, expected_bytes, status,
                  expires_at <= clock_timestamp() AS expired,
                  expires_at <= clock_timestamp() - interval '15 minutes' AS cleanup_due,
                  quarantine_deleted_at IS NULL AS cleanup_pending
             FROM media.upload_sessions
            WHERE id = $1 AND user_id = $2 AND purpose = 'standard'
            FOR UPDATE NOWAIT`,
          [candidate.id, candidate.user_id]);
        const row = selected.rows[0];
        if (!row) return null;
        let terminalStatus = row.status;
        if (row.status === 'pending' || row.status === 'queued') {
          if (!row.expired) return null;
          const expired = await client.query(
            `UPDATE media.upload_sessions SET status = 'expired'
              WHERE id = $1 AND user_id = $2 AND purpose = 'standard'
                AND status IN ('pending', 'queued') AND expires_at <= clock_timestamp()
              RETURNING id`, [candidate.id, candidate.user_id]);
          if (expired.rowCount !== 1) return null;
          const released = await client.query(
            `UPDATE media.storage_ledger SET bytes_reserved = bytes_reserved - $1, last_reconciled_at = now()
              WHERE user_id = $2 AND bytes_reserved >= $1 RETURNING user_id`,
            [row.expected_bytes, candidate.user_id]);
          if (released.rowCount !== 1) throw new Error('media_reservation_unavailable');
          if (!row.cleanup_due) return null;
          terminalStatus = 'expired';
        } else if (!['approved', 'rejected', 'expired', 'cancelled'].includes(row.status)
          || !row.cleanup_pending || !row.cleanup_due) {
          return null;
        }
        if (!env.ERASURE_RECOVERY) return null;
        let orphanDerivativeKey: string | null = null;
        if (terminalStatus !== 'approved') {
          const derivativeKey = row.object_key.endsWith('/g1')
            ? `approved/${candidate.user_id}/${candidate.id}/g1.webp`
            : `approved/${candidate.user_id}/${candidate.id}.webp`;
          const references = await client.query<{ referenced: boolean }>(
            `SELECT EXISTS (SELECT 1 FROM media.objects WHERE object_key = $1)
                    OR EXISTS (SELECT 1 FROM media.variants WHERE object_key = $1) AS referenced`,
            [derivativeKey]);
          if (references.rows[0]?.referenced !== true) orphanDerivativeKey = derivativeKey;
        }
        return { quarantineKey: row.object_key, orphanDerivativeKey };
      });
      if (!cleanup) continue;
      if (!env.MEDIA_QUARANTINE) throw new Error('media_quarantine_not_configured');
      await deleteUnheldObject(env, 'quarantine', candidate.user_id, cleanup.quarantineKey);
      if (cleanup.orphanDerivativeKey) {
        if (!env.MEDIA_APPROVED) throw new Error('media_approved_not_configured');
        await deleteUnheldObject(env, 'approved', candidate.user_id, cleanup.orphanDerivativeKey);
      }
      await transaction(env.DB_JOBS_FRESH, async client => {
        await client.query(
          `UPDATE media.upload_sessions SET quarantine_deleted_at = clock_timestamp()
            WHERE id = $1 AND user_id = $2 AND purpose = 'standard'
              AND status IN ('approved', 'rejected', 'expired', 'cancelled')
              AND quarantine_deleted_at IS NULL
              AND expires_at <= clock_timestamp() - interval '15 minutes'`,
          [candidate.id, candidate.user_id]);
      });
    } catch (error) {
      logEvent({ service: 'lythaus-jobs', event: 'standard_media_expiry_cleanup_failed', sessionId: candidate.id,
        error: error instanceof Error ? error.message : 'cleanup_failed' });
    }
  }
}

export async function reconcileExpiredExports(env: Env): Promise<void> {
  if (!env.ERASURE_RECOVERY) return;
  type ExpiredExport = { id: string; request_id: string; subject_id: string; object_key: string };
  let cursor: string | null = null;
  for (;;) {
    const due: { rows: ExpiredExport[] } = await query<ExpiredExport>(env.DB_PRIVACY_FRESH, `
      SELECT m.id,m.request_id,r.subject_id,m.object_key FROM privacy.export_manifests m
        JOIN privacy.requests r ON r.id=m.request_id
       WHERE ($1::uuid IS NULL OR m.id>$1) AND r.request_type='export' AND r.state='completed'
         AND m.expires_at<=clock_timestamp() AND NOT privacy.alpha_subject_has_hold(r.subject_id)
         AND NOT EXISTS (SELECT FROM privacy.request_events e WHERE e.request_id=r.id
           AND e.event_type='export_object_purged' AND e.metadata->>'objectKey'=m.object_key)
       ORDER BY m.id LIMIT 100`, [cursor]);
    for (const candidate of due.rows) {
      try {
        await deleteUnheldObject(env, 'exports', candidate.subject_id, candidate.object_key);
        await transaction(env.DB_PRIVACY_FRESH, async client => {
          await client.query('SELECT id FROM privacy.requests WHERE id=$1 FOR UPDATE', [candidate.request_id]);
          await client.query(`INSERT INTO privacy.request_events(id,request_id,event_type,metadata)
            SELECT $1,$2,'export_object_purged',jsonb_build_object('objectKey',$3::text)
             WHERE EXISTS(SELECT FROM privacy.export_manifests WHERE request_id=$2 AND object_key=$3 AND expires_at<=clock_timestamp())
               AND NOT EXISTS(SELECT FROM privacy.request_events WHERE request_id=$2 AND event_type='export_object_purged' AND metadata->>'objectKey'=$3)`,
            [uuidv7(), candidate.request_id, candidate.object_key]);
        });
      } catch {
        logEvent({ service: 'lythaus-jobs', event: 'expired_export_cleanup_pending' });
      }
    }
    if (due.rows.length < 100) return;
    cursor = due.rows[due.rows.length - 1].id;
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const pathname = new URL(request.url).pathname;
    if (pathname === JOBS_SESSION_PATH) {
      return handleJobsReputationSessionDiagnostic(request, env, hasReadinessAuthorization(request, env));
    }
    if (pathname === '/internal/email/lifecycle' && request.method === 'POST') {
      return handleTransactionalEmailLifecycleWebhook(request, env);
    }
    if (pathname === '/internal/email/delivery-evidence' && request.method === 'GET') {
      if (!hasReadinessAuthorization(request, env)) return new Response(null, { status: 404 });
      const params = new URL(request.url).searchParams;
      const correlationId = params.get('correlation_id');
      const windowStart = params.get('window_start');
      const windowEnd = params.get('window_end');
      const challengeIds = params.getAll('challenge_id');
      if (!correlationId || !windowStart || !windowEnd) return json({ error: 'evidence_filter_required' }, { status: 400 });
      try {
        return json(await readTransactionalEmailDeliveryEvidence(env, {
          correlationId,
          windowStart,
          windowEnd,
          ...(challengeIds.length ? { challengeIds } : {}),
        }));
      } catch {
        return json({ error: 'evidence_filter_invalid' }, { status: 400 });
      }
    }
    if (pathname === '/internal/readiness/transactional-email-key-compatibility' && request.method === 'POST') {
      return proveTransactionalEmailKeyCompatibility(request, env);
    }
    if (request.method === 'GET' && pathname === '/internal/readiness/database-identity') {
      if (!hasReadinessAuthorization(request, env)) return new Response(null, { status: 404 });
      const [jobs, privacy] = await Promise.all([
        inspectDatabaseIdentity(env.DB_JOBS_FRESH, databaseExpectationsFromEnv(env)),
        inspectDatabaseIdentity(env.DB_PRIVACY_FRESH, databaseExpectationsFromEnv(env)),
      ]);
      const readiness = jobs.readiness === 'pass' && privacy.readiness === 'pass' ? 'pass' : 'fail';
      return json({
        service: 'lythaus-jobs',
        workerVersionId: env.WORKER_VERSION.id,
        releaseTag: env.WORKER_VERSION.tag,
        databases: {
          jobs: databaseReadinessResponse(jobs, env.AUTHENTICATED_ACCEPTANCE_PROVEN === 'true'),
          privacy: databaseReadinessResponse(privacy, env.AUTHENTICATED_ACCEPTANCE_PROVEN === 'true'),
        },
        branchFingerprint: 'unknown',
        readiness,
        readyForAuthentication: env.AUTHENTICATED_ACCEPTANCE_PROVEN === 'true' && readiness === 'pass' && jobs.budgetLedgerApplied && privacy.budgetLedgerApplied,
        }, { headers: { 'cache-control': 'private, no-store' } });
    }
    if (request.method === 'GET' && pathname === '/internal/readiness/budget-hard-stop') {
      if (!hasReadinessAuthorization(request, env)) return new Response(null, { status: 404 });
      return json(await simulateBudgetHardStop(env), { headers: { 'cache-control': 'private, no-store' } });
    }
    return json({ status: 'ok', service: 'lythaus-jobs' });
  },

  async queue(batch: QueueBatch, env: Env): Promise<void> {
    if (batch.queue === EMAIL_LIFECYCLE_QUEUE) {
      await processEmailLifecycleQueue(batch, env);
      return;
    }
    for (const message of batch.messages) {
      try {
        await processMessage(message, env);
      } catch (error) {
        logEvent({ service: 'lythaus-jobs', queue: batch.queue, messageId: message.id, error: error instanceof Error ? error.message : 'job_failed' });
        message.retry();
      }
    }
  },

  async scheduled(_event: unknown, env: Env): Promise<void> {
    await activityMeasurementScheduledWork(env.DB_PRIVACY_FRESH, async () => {
      await reconcileExpiredStandardMediaSessions(env);
      await reconcileExpiredExports(env);
      await reconcilePrivateAuthenticityExpiry(env);
      const monthlyResult = await reconcileDeferredMonthlyReputation(env).catch((error: unknown) => {
        if (isMonthlyPermissionError(error)) return error;
        throw error;
      });
      await reconcileMonthlyEarning(env);
      await reconcileCommunityAppeals(env);
      await reconcileMonthlyPeerParticipation(env);
      await reconcileMonthlyAssembly(env);
      await reconcileMonthlyRewardSnapshots(env);
      await relayTransactionalEmailOutbox(env);
      await relayOutbox(env);
      await deliverAdminOutcomeNotifications(env);
      const now = new Date();
      if (env.RETENTION_CLEANUP && now.getUTCHours() === 2 && now.getUTCMinutes() === 0) {
        const runId = new Date().toISOString().slice(0, 10);
        await ensureWorkflowCreate(env.RETENTION_CLEANUP, `retention-${runId}`, { runId });
      }
      if (env.BACKUP_VALIDATION && now.getUTCDate() === 1 && now.getUTCHours() === 3 && now.getUTCMinutes() === 0) {
        const runId = now.toISOString().slice(0, 10);
        await ensureWorkflowCreate(env.BACKUP_VALIDATION, `backup-validation-${runId}`, { runId });
      }
      if (monthlyResult instanceof Error) throw monthlyResult;
    });
  },
};

class ErasureBlocked extends Error {
  readonly activityEventId: string;
  constructor(activityEventId: string) {
    super('privacy_deletion_blocked');
    this.activityEventId = activityEventId;
  }
}

type ErasureStep = (name: string, action: () => Promise<string | boolean | number>) => Promise<void>;

async function requireNoAccountHold(binding: HyperdriveBinding, subjectId: string): Promise<void> {
  const hold = await query<{ active: boolean }>(binding, 'SELECT privacy.alpha_subject_has_hold($1) AS active', [subjectId]);
  if (hold.rows[0]?.active !== false) throw new Error('privacy_deletion_on_hold');
}

async function checkHoldAfterSubjectLock(client: DatabaseClient, subjectId: string): Promise<void> {
  // The caller holds FOR UPDATE on identity.users. Read holds in a new statement after taking that lock.
  const hold = await client.query<{ active: boolean }>('SELECT privacy.alpha_subject_has_hold($1) AS active', [subjectId]);
  if (hold.rows[0]?.active !== false) throw new Error('privacy_deletion_on_hold');
}

export class AccountDeleteWorkflow extends WorkflowEntrypoint<Env, { subjectId: string; requestId: string }> {
  async run(event: WorkflowEvent<{ subjectId: string; requestId: string }>, step: WorkflowStep): Promise<{ subjectId: string; state: string }> {
    const subjectId = event.payload.subjectId;
    const requestedId = event.payload.requestId;
    const requestId = await step.do('resolve-request', async () => {
      await query(this.env.DB_PRIVACY_FRESH, `SELECT privacy.reconcile_subject_data_locations($1)`, [subjectId]);
      await reconcileMonthlyReputationDataLocations(this.env.DB_PRIVACY_FRESH, subjectId);
      await activityMeasurementPrivacyReconcile(this.env.DB_PRIVACY_FRESH, subjectId);
      const result = await query<{ id: string }>(this.env.DB_PRIVACY_FRESH,
        `SELECT id FROM privacy.requests WHERE id = $1 AND subject_id = $2 AND request_type = 'delete'`, [requestedId, subjectId]);
      if (!result.rows[0]) throw new Error('privacy_delete_request_not_found');
      await query(this.env.DB_PRIVACY_FRESH,
        `INSERT INTO privacy.request_events (id, request_id, event_type, metadata)
         SELECT $1, $2, 'workflow_started', $3::jsonb
          WHERE NOT EXISTS (SELECT 1 FROM privacy.request_events WHERE request_id = $2 AND event_type = 'workflow_started')`,
        [uuidv7(), result.rows[0].id, JSON.stringify({ subjectId })]);
      return result.rows[0].id;
    });

    await step.do('lock-account-and-revoke-sessions', async () => {
      await transaction(this.env.DB_PRIVACY_FRESH, async (client) => {
        await client.query(`UPDATE identity.users SET status = 'locked', updated_at = now() WHERE id = $1 AND status IN ('active', 'locked')`, [subjectId]);
        await client.query(`UPDATE identity.auth_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [subjectId]);
        await client.query(`UPDATE identity.refresh_token_families SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [subjectId]);
      });
      return true;
    });

    const evaluateHolds = () => transaction(this.env.DB_PRIVACY_FRESH, async (client) => {
      const result = await client.query<{ id: string }>(`SELECT id FROM privacy.legal_holds WHERE subject_id = $1 AND active`, [subjectId]);
      const plan = legalHoldPlan(result.rows[0]?.id);
      if (plan.state !== 'blocked') return { ...plan, activityEventId: null };
      await client.query(
        `UPDATE privacy.requests SET state = 'blocked' WHERE id = $1 AND state <> 'completed'`, [requestId]);
      await client.query(
        `INSERT INTO privacy.request_events (id, request_id, event_type, metadata)
         SELECT $1, $2, $3, $4::jsonb
          WHERE NOT EXISTS (SELECT 1 FROM privacy.request_events WHERE request_id = $2 AND event_type = $3)`,
        [uuidv7(), requestId, plan.requestEventType, JSON.stringify({ legalHoldId: plan.legalHoldId })]);
      const activity = await recordUserActivity(client, {
        id: uuidv7(), userId: subjectId,
        eventType: plan.activity.eventType, category: 'privacy', source: 'workflow',
        sourceEventId: requestId, correlationId: requestId,
        title: plan.activity.title, explanation: plan.activity.explanation, result: plan.activity.result,
        reasonCode: plan.activity.reasonCode, policyVersion: ACTIVITY_POLICY_VERSION,
        objectType: 'privacy_request', objectId: requestId, reputationEffect: 'none', appealable: false,
        retentionClass: 'security', metadata: { requestType: 'delete', requestState: 'blocked' },
        createdAt: new Date().toISOString(),
      });
      return { ...plan, activityEventId: activity.id };
    });
    const finishBlocked = async (activityEventId: string) => {
      await step.do('record-legal-hold-outcome', async () => {
        await transaction(this.env.DB_JOBS_FRESH, (client) => insertPreferenceAwareNotification(client, {
          recipientId: subjectId, notificationType: 'privacy.deletion_blocked', entityId: requestId,
          sourceEventId: requestId, policyVersion: ACTIVITY_POLICY_VERSION,
          preferenceClass: 'always', activityEventId,
        }));
        return true;
      });
      return { subjectId, state: 'blocked' };
    };
    const hold = await step.do('evaluate-legal-holds', evaluateHolds);
    if (hold.state === 'blocked') return finishBlocked(hold.activityEventId);
    const pendingStorage = await step.do('check-retained-export-originals', () =>
      deferRetainedExportErasure(this.env.DB_PRIVACY_FRESH,this.env.PRIVATE_EXPORTS,subjectId,requestId));
    if (pendingStorage) return {subjectId,state:'processing'};

    const runStep: ErasureStep = async (name, action) => {
      const outcome = await step.do(name, async () => {
        try {
          await requireNoAccountHold(this.env.DB_PRIVACY_FRESH, subjectId);
          return await action();
        } catch (error) {
          if (!(error instanceof Error) || error.message !== 'privacy_deletion_on_hold') throw error;
          const latest = await evaluateHolds();
          if (latest.state !== 'blocked') throw error;
          return { blockedActivityId: latest.activityEventId };
        }
      });
      if (typeof outcome === 'object') throw new ErasureBlocked(outcome.blockedActivityId);
    };
    try {
      return await this.eraseUnheldSubject(subjectId, requestId, runStep, step);
    } catch (error) {
      if (error instanceof ErasureBlocked) return finishBlocked(error.activityEventId);
      throw error;
    }
  }

  private async eraseUnheldSubject(subjectId: string, requestId: string, runStep: ErasureStep, step: WorkflowStep) {
    await runStep('purge-account-activity-for-deletion', () => activityMeasurementPrivacyDelete(this.env.DB_PRIVACY_FRESH, requestId, subjectId));

    await runStep('purge-support-feedback-for-deletion', async () => {
      await purgeSupportFeedbackForPrivacy(this.env, requestId);
      await recordDeletedSupportLocation(this.env, subjectId);
      return true;
    });

    await runStep('purge-private-alpha', () => purgeSubjectAlpha(this.env, subjectId));
    const betaPending = await step.do('check-private-beta', async () => {
      const cases = await query(this.env.DB_JOBS_FRESH,
        'SELECT case_id FROM moderation.authenticity_beta WHERE owner_id=$1 AND purged_at IS NULL LIMIT 1', [subjectId]);
      return cases.rowCount === 1;
    });
    if (betaPending) {
      await runStep('tombstone-private-beta',async()=>{await tombstoneBetaCases(this.env.DB_JOBS_FRESH,subjectId); return true;});
      await step.sleep('wait-private-beta-upload-expiry','16 minutes');
      await runStep('purge-private-beta',async()=>{
        const remaining=await purgeBetaMedia(this.env.DB_JOBS_FRESH,this.env.MEDIA_QUARANTINE,subjectId,this.env.ERASURE_RECOVERY);
        if (remaining>0) {
          await requireNoAccountHold(this.env.DB_PRIVACY_FRESH, subjectId);
          throw new Error('beta_purge_pending');
        }
        return true;
      });
    }
    await runStep('redact-authoritative-content', async () => {
      await transaction(this.env.DB_JOBS_FRESH, async (client) => {
        const subject = await client.query('SELECT status FROM trust.lock_reputation_subject($1::uuid)', [subjectId]);
        if (subject.rowCount !== 1) throw new Error('privacy_subject_not_found');
        await checkHoldAfterSubjectLock(client, subjectId);
        await client.query(`UPDATE content.comments SET body = '[deleted]', moderation_state = 'blocked' WHERE author_id = $1`, [subjectId]);
        await client.query(`UPDATE content.posts SET body = '[deleted]', visibility = 'private', moderation_state = 'blocked', published_at = NULL, updated_at = now() WHERE author_id = $1`, [subjectId]);
        await client.query(
          `UPDATE moderation.cases moderation_case
              SET state = 'superseded', resolved_at = COALESCE(resolved_at, now())
            WHERE moderation_case.state = 'open'
              AND (
                (moderation_case.content_type = 'profile' AND moderation_case.content_id = $1)
                OR (moderation_case.content_type = 'post' AND EXISTS (
                  SELECT 1 FROM content.posts post
                   WHERE post.id = moderation_case.content_id AND post.author_id = $1
                ))
                OR (moderation_case.content_type = 'comment' AND EXISTS (
                  SELECT 1 FROM content.comments comment
                   WHERE comment.id = moderation_case.content_id AND comment.author_id = $1
                ))
              )`,
          [subjectId],
        );
        await client.query(`DELETE FROM feed.author_outbox WHERE author_id = $1`, [subjectId]);
        await client.query(`DELETE FROM feed.discovery_candidates WHERE post_id IN (SELECT id FROM content.posts WHERE author_id = $1)`, [subjectId]);
        await client.query(`DELETE FROM feed.user_inbox WHERE user_id = $1`, [subjectId]);
        await client.query(`DELETE FROM feed.feed_events WHERE recipient_id = $1`, [subjectId]);
        await client.query(`DELETE FROM feed.notifications WHERE recipient_id = $1`, [subjectId]);
        await client.query(`DELETE FROM feed.notification_devices WHERE user_id = $1`, [subjectId]);
        await client.query(`DELETE FROM feed.notification_preferences WHERE user_id = $1`, [subjectId]);
        await client.query(`DELETE FROM social.follows WHERE follower_id = $1 OR followed_id = $1`, [subjectId]);
        await client.query(`DELETE FROM social.blocks WHERE blocker_id = $1 OR blocked_id = $1`, [subjectId]);
        await client.query(`DELETE FROM social.mutes WHERE muter_id = $1 OR muted_id = $1`, [subjectId]);
        await client.query(`DELETE FROM social.reactions WHERE user_id = $1`, [subjectId]);
        await purgeContributionFeedback(client, subjectId);
        await client.query(`DELETE FROM social.bookmarks WHERE user_id = $1`, [subjectId]);
        await client.query(`DELETE FROM trust.accountability_signals WHERE user_id = $1`, [subjectId]);
        await client.query(`DELETE FROM trust.reputation_balances WHERE user_id = $1`, [subjectId]);
        await client.query(`UPDATE moderation.appeals SET statement = NULL WHERE appellant_id = $1`, [subjectId]);
        await client.query(
          `DELETE FROM system.idempotency_keys
            WHERE actor_id = $1 AND response ->> 'state' = 'completed'`,
          [subjectId],
        );
        await client.query(
          `UPDATE system.idempotency_keys
              SET actor_id = NULL
            WHERE actor_id = $1`,
          [subjectId],
        );
        await client.query(
          `DELETE FROM system.consumer_inbox
            WHERE jsonb_path_exists(
              payload,
              '$.** ? (@ == $subject)',
              jsonb_build_object('subject', to_jsonb($1::text))
            )`,
          [subjectId],
        );
        await client.query(
          `UPDATE system.outbox_events
              SET actor_id = NULL, payload = '{}'::jsonb
            WHERE actor_id = $1
               OR aggregate_id = $1
               OR jsonb_path_exists(
                 payload,
                 '$.** ? (@ == $subject)',
                 jsonb_build_object('subject', to_jsonb($1::text))
               )`,
          [subjectId],
        );
      });
      await transaction(this.env.DB_PRIVACY_FRESH, async (client) => {
        const subject = await client.query<{ id: string }>(
          `SELECT id FROM identity.users WHERE id = $1 FOR UPDATE`, [subjectId]);
        if (!subject.rows[0]) throw new Error('privacy_subject_not_found');
        await checkHoldAfterSubjectLock(client, subjectId);
        await client.query(`DELETE FROM identity.auth_sessions WHERE user_id = $1`, [subjectId]);
        await client.query(`DELETE FROM identity.refresh_token_families WHERE user_id = $1`, [subjectId]);
        await client.query(`DELETE FROM identity.provider_links WHERE user_id = $1`, [subjectId]);
        await client.query(`DELETE FROM identity.email_credentials WHERE user_id = $1`, [subjectId]);
        await client.query(`DELETE FROM identity.contact_emails WHERE user_id = $1`, [subjectId]);
        await client.query(`DELETE FROM identity.user_entitlements WHERE user_id = $1`, [subjectId]);
        await client.query(`DELETE FROM identity.email_verification_tokens WHERE user_id = $1`, [subjectId]);
        await client.query(`DELETE FROM identity.password_reset_tokens WHERE user_id = $1`, [subjectId]);
        await client.query(`DELETE FROM identity.handles WHERE user_id = $1`, [subjectId]);
        await client.query(`DELETE FROM identity.user_region_preferences WHERE user_id = $1`, [subjectId]);
        await client.query(`DELETE FROM identity.admin_memberships WHERE user_id = $1`, [subjectId]);
        await client.query(`DELETE FROM social.profile_private_fields WHERE user_id = $1`, [subjectId]);
        await client.query(`DELETE FROM social.profiles WHERE user_id = $1`, [subjectId]);
        await client.query(`DELETE FROM social.custom_feeds WHERE user_id = $1`, [subjectId]);
        await client.query(`DELETE FROM editorial.applications WHERE user_id = $1`, [subjectId]);
        await client.query(`DELETE FROM editorial.memberships WHERE user_id = $1`, [subjectId]);
        await client.query(`DELETE FROM privacy.retention_rules WHERE user_id = $1`, [subjectId]);
        await client.query(`DELETE FROM trust.user_activity_events WHERE user_id = $1`, [subjectId]);
        await client.query(`DELETE FROM trust.reputation_profiles WHERE user_id = $1`, [subjectId]);
        await client.query(`DELETE FROM trust.reward_redemptions WHERE user_id = $1`, [subjectId]);
        await client.query(`UPDATE identity.users SET status = 'deleted', display_name = '[deleted]', deleted_at = COALESCE(deleted_at, now()), updated_at = now() WHERE id = $1`, [subjectId]);
      });
      return true;
    });

    await runStep('purge-terminal-reputation-balance', async () => {
      await transaction(this.env.DB_JOBS_FRESH, async (client) => {
        const subject = await client.query<{ status: string }>(
          `SELECT status FROM trust.lock_reputation_subject($1::pg_catalog.uuid)`, [subjectId]);
        if (subject.rows[0]?.status !== 'deleted') throw new Error('privacy_subject_not_terminal');
        await checkHoldAfterSubjectLock(client, subjectId);
        await client.query(`DELETE FROM trust.reputation_balances WHERE user_id = $1`, [subjectId]);
      });
      return true;
    });

    await runStep('reset-presentation-preferences', async () => {
      await transaction(this.env.DB_PRIVACY_FRESH, client => resetPresentationPreferences(client, subjectId));
      return true;
    });

    await runStep('fence-standard-media-sessions-for-deletion', async () => {
      await transaction(this.env.DB_JOBS_FRESH, async (client) => {
        await client.query(`UPDATE media.upload_sessions SET status = 'expired'
          WHERE user_id = $1 AND purpose = 'standard' AND status IN ('pending', 'queued')`, [subjectId]);
      });
      return true;
    });

    await runStep('purge-media-and-mark-locator', async () => {
      if (!this.env.MEDIA_APPROVED || !this.env.MEDIA_QUARANTINE) throw new Error('media_purge_not_configured');
      if (!this.env.PRIVATE_EXPORTS) throw new Error('private_exports_not_configured');
      const objects = await query<{ id: string; object_key: string; sha256: string | null }>(this.env.DB_JOBS_FRESH, `SELECT id, object_key, sha256 FROM media.objects WHERE owner_id = $1 AND deleted_at IS NULL`, [subjectId]);
      for (const object of objects.rows) await deleteUnheldObject(this.env, mediaStorage(object.object_key), subjectId, object.object_key);
      const uploads = await query<{ id: string; object_key: string }>(this.env.DB_JOBS_FRESH,
        `SELECT id, object_key FROM media.upload_sessions WHERE user_id = $1 AND purpose = 'standard'`, [subjectId]);
      for (const upload of uploads.rows) {
        await deleteUnheldObject(this.env, 'quarantine', subjectId, upload.object_key);
        const derivative = upload.object_key.endsWith('/g1') ? `approved/${subjectId}/${upload.id}/g1.webp` : `approved/${subjectId}/${upload.id}.webp`;
        await deleteUnheldObject(this.env, 'approved', subjectId, derivative);
      }
      const exports = await query<{id:string;object_key:string|null;retained:boolean}>(this.env.DB_PRIVACY_FRESH, `
        SELECT r.id,m.object_key,EXISTS(SELECT FROM privacy.request_events e
          WHERE e.request_id=r.id AND e.event_type='retained_export_reserved') AS retained
        FROM privacy.requests r LEFT JOIN privacy.export_manifests m ON m.request_id=r.id
        WHERE r.subject_id=$1 AND r.request_type='export'`, [subjectId]);
      const ordinaryExports = exports.rows.filter(row => row.object_key || !row.retained);
      const exportKeys = new Set(ordinaryExports.map(row => row.object_key ?? `exports/${subjectId}/${row.id}/g1.json`));
      for (const key of exportKeys) await deleteUnheldObject(this.env, 'exports', subjectId, key);
      if (!exports.rows.length || ordinaryExports.length) {
        const remaining = await this.env.PRIVATE_EXPORTS.list({ prefix: `exports/${subjectId}/`, limit: 1 });
        if (remaining.objects.length || remaining.truncated) throw new Error('privacy_export_storage_unreconciled');
      }
      await transaction(this.env.DB_JOBS_FRESH, async (client) => {
        await client.query('SELECT status FROM trust.lock_reputation_subject($1::uuid)', [subjectId]);
        await checkHoldAfterSubjectLock(client, subjectId);
        for (const object of objects.rows) {
          await client.query(
            `INSERT INTO media.deletion_events (id, object_id, owner_id, reason_code, completed_at, evidence_hash)
             SELECT $1, $2, $3, 'ACCOUNT_DELETION', now(), $4
              WHERE NOT EXISTS (
                SELECT 1 FROM media.deletion_events
                 WHERE object_id = $2 AND reason_code = 'ACCOUNT_DELETION' AND completed_at IS NOT NULL
              )`,
            [uuidv7(), object.id, subjectId, object.sha256],
          );
        }
        await client.query(`UPDATE media.objects SET state = 'deleted', deleted_at = COALESCE(deleted_at, now())
          WHERE owner_id = $1 AND id = ANY($2::uuid[])`, [subjectId, objects.rows.map(object => object.id)]);
        await client.query(`UPDATE media.upload_sessions SET status = 'expired' WHERE user_id = $1 AND status IN ('pending', 'queued')`, [subjectId]);
        await client.query(`DELETE FROM media.storage_ledger WHERE user_id = $1`, [subjectId]);
      });
      await transaction(this.env.DB_PRIVACY_FRESH, async (client) => {
        await client.query('SELECT id FROM identity.users WHERE id = $1 FOR UPDATE', [subjectId]);
        await checkHoldAfterSubjectLock(client, subjectId);
        await client.query(
          `DELETE FROM privacy.export_manifests manifest
            USING privacy.requests privacy_request
           WHERE manifest.request_id = privacy_request.id
             AND privacy_request.subject_id = $1`,
          [subjectId],
        );
        await client.query(
          `UPDATE privacy.subject_data_locations
              SET deletion_state = CASE
                    WHEN resource_reference IN (
                      'identity.users', 'identity.consent_records',
                      'content.posts', 'content.comments', 'content.content_declarations',
                      'trust.provenance_events', 'trust.human_contribution_events', 'trust.reputation_events',
                      'media.objects', 'media.upload_sessions',
                      'moderation.content_flags', 'moderation.appeals', 'moderation.enforcement_events',
                      'moderation.reviewer_qualifications', 'moderation.appeal_assignments',
                      'moderation.appeal_review_votes', 'moderation.appeal_adjudications',
                      'moderation.appeal_outcomes', 'moderation.appeal_outcome_effects',
                      'editorial.peer_reviews', 'editorial.publications',
                      'privacy.requests', 'privacy.request_events', 'privacy.legal_holds',
                      'trust.monthly_reputation_sources', 'trust.monthly_reputation_assessments',
                      'trust.monthly_earning_week_revisions', 'trust.monthly_reward_snapshots',
                      'trust.monthly_reward_snapshot_corrections', 'support.requests'
                    ) THEN 'retained'
                    ELSE 'deleted'
                  END,
                  last_verified_at = now()
            WHERE subject_id = $1`,
          [subjectId],
        );
      });
      return objects.rows.length + uploads.rows.length + exportKeys.size;
    });

    await runStep('verify-support-deletion-locations', async () => {
      const pending = await transaction(this.env.DB_PRIVACY_FRESH, client => reconcileSupportPrivacyDeletionLocations(client, subjectId));
      if (pending > 0) throw new Error('support_privacy_deletion_pending');
      return true;
    });

    await runStep('complete-request-and-tombstone', async () => {
      const evidence = new TextEncoder().encode(`${subjectId}:${requestId}:${new Date().toISOString()}`);
      const digest = await crypto.subtle.digest('SHA-256', evidence);
      const evidenceHash = Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join('');
      await transaction(this.env.DB_PRIVACY_FRESH, async (client) => {
        await client.query('SELECT id FROM identity.users WHERE id = $1 FOR UPDATE', [subjectId]);
        await checkHoldAfterSubjectLock(client, subjectId);
        if (await reconcileSupportPrivacyDeletionLocations(client, subjectId) > 0) throw new Error('support_privacy_deletion_pending');
        await client.query(`INSERT INTO privacy.deletion_tombstones (subject_id, evidence_hash) VALUES ($1, $2) ON CONFLICT (subject_id) DO UPDATE SET completed_at = now(), evidence_hash = EXCLUDED.evidence_hash`, [subjectId, evidenceHash]);
        await client.query(
          `INSERT INTO privacy.subject_data_locations
             (subject_id, store_type, resource_reference, entity_type, entity_id,
              authoritative_or_derived, retention_class, deletion_state, last_verified_at)
           VALUES ($1, 'planetscale', 'privacy.deletion_tombstones', 'deletion_tombstone', $1,
             'authoritative', 'audit', 'retained', now())
           ON CONFLICT (subject_id, store_type, resource_reference, entity_type, entity_key)
           DO UPDATE SET deletion_state = 'retained', last_verified_at = now()`,
          [subjectId],
        );
        await client.query(`UPDATE privacy.requests SET state = 'completed', completed_at = now() WHERE id = $1`, [requestId]);
        await client.query(`INSERT INTO privacy.request_events (id, request_id, event_type, metadata)
          SELECT $1, $2, 'completed', $3::jsonb
           WHERE NOT EXISTS (SELECT 1 FROM privacy.request_events WHERE request_id = $2 AND event_type = 'completed')`, [uuidv7(), requestId, JSON.stringify({ evidenceHash })]);
        await recordUserActivity(client, {
          id: uuidv7(), userId: subjectId,
          eventType: 'account.deletion_completed', category: 'account', source: 'workflow',
          sourceEventId: requestId, correlationId: requestId,
          title: 'Account deletion completed',
          explanation: 'Your account deletion completed subject to the documented audit and legal-retention rules.',
          result: 'succeeded', policyVersion: ACTIVITY_POLICY_VERSION,
          objectType: 'privacy_request', objectId: requestId, reputationEffect: 'none', appealable: false,
          retentionClass: 'security', metadata: { sessionAction: 'account_deleted' },
          createdAt: new Date().toISOString(),
        });
      });
      return evidenceHash;
    });
    return { subjectId, state: 'completed' };
  }
}

export class AccountExportWorkflow extends WorkflowEntrypoint<Env, { subjectId: string; requestId: string }> {
  async run(event: WorkflowEvent<{ subjectId: string; requestId: string }>, step: WorkflowStep): Promise<{ subjectId: string; state: string }> {
    const subjectId = event.payload.subjectId;
    const requestedId = event.payload.requestId;
    const exportsBucket = this.env.PRIVATE_EXPORTS;
    if (!exportsBucket) throw new Error('private_exports_not_configured');
    const requestId = await step.do('resolve-export-request', async () => {
      await query(this.env.DB_PRIVACY_FRESH, `SELECT privacy.reconcile_subject_data_locations($1)`, [subjectId]);
      await reconcileMonthlyReputationDataLocations(this.env.DB_PRIVACY_FRESH, subjectId);
      await activityMeasurementPrivacyReconcile(this.env.DB_PRIVACY_FRESH, subjectId);
      const result = await query<{ id: string }>(this.env.DB_PRIVACY_FRESH,
        `SELECT id FROM privacy.requests WHERE id = $1 AND subject_id = $2 AND request_type = 'export'`, [requestedId, subjectId]);
      if (!result.rows[0]) throw new Error('privacy_export_request_not_found');
      await query(this.env.DB_PRIVACY_FRESH,
        `INSERT INTO privacy.request_events (id, request_id, event_type, metadata)
         SELECT $1, $2, 'workflow_started', $3::jsonb
          WHERE NOT EXISTS (SELECT 1 FROM privacy.request_events WHERE request_id = $2 AND event_type = 'workflow_started')`,
        [uuidv7(), result.rows[0].id, JSON.stringify({ subjectId })]);
      return result.rows[0].id;
    });

    const passport = await step.do('build-data-passport', async () => {
      const [identity, locations, privateProfileField, consentRecords, contactEmailField, entitlement, rewardRedemptions, accountEvents] = await Promise.all([
        query(this.env.DB_PRIVACY_FRESH, presentationPreferencesIdentityExportQuery, [subjectId]),
        query(this.env.DB_PRIVACY_FRESH, `SELECT store_type, resource_reference, entity_type, entity_id, authoritative_or_derived, retention_class, legal_hold_state, deletion_state, last_verified_at FROM privacy.subject_data_locations WHERE subject_id = $1`, [subjectId]),
        query<{ encrypted_payload: string; encryption_key_version: string }>(
          this.env.DB_PRIVACY_FRESH,
          `SELECT convert_from(encrypted_payload, 'utf8') AS encrypted_payload, encryption_key_version
             FROM social.profile_private_fields
            WHERE user_id = $1`,
          [subjectId],
        ),
        query(this.env.DB_PRIVACY_FRESH,
          `SELECT id, purpose, policy_version, granted, created_at
             FROM identity.consent_records
            WHERE user_id = $1
            ORDER BY created_at, id`,
          [subjectId],
        ),
        query<{ ciphertext: string; encryptionKeyVersion: string }>(
          this.env.DB_PRIVACY_FRESH,
          `SELECT convert_from(email_ciphertext, 'utf8') AS ciphertext,
                  encryption_key_version AS "encryptionKeyVersion"
             FROM identity.contact_emails
            WHERE user_id = $1`,
          [subjectId],
        ),
        query(this.env.DB_PRIVACY_FRESH,
          `SELECT user_id, subscription_tier, updated_by, updated_at
             FROM identity.user_entitlements
            WHERE user_id = $1`,
          [subjectId],
        ),
        query(this.env.DB_PRIVACY_FRESH,
          `SELECT id, reward_id, reward_level, reward_title, status, redeemed_at
             FROM trust.reward_redemptions
            WHERE user_id = $1
            ORDER BY redeemed_at, id`,
          [subjectId],
        ),
        query(this.env.DB_PRIVACY_FRESH,
          `SELECT id, event_type, created_at
             FROM identity.account_events
            WHERE user_id = $1
            ORDER BY created_at, id`,
          [subjectId],
        ),
      ]);
      const exportedIdentity = validatedPresentationPreferencesIdentity(identity.rows[0]);
      const privateIdentity = await decryptPrivatePassportIdentity({
        encryptionKey: this.env.PII_ENCRYPTION_KEY_V1,
        privateProfile: privateProfileField.rows[0]
          ? {
            ciphertext: privateProfileField.rows[0].encrypted_payload,
            encryptionKeyVersion: privateProfileField.rows[0].encryption_key_version,
          }
          : undefined,
        contactEmail: contactEmailField.rows[0],
        decrypt: decryptField,
      });
      const monthlyReputationReports = this.env.MONTHLY_REPUTATION_SNAPSHOT_RULES
        ? await transaction(this.env.DB_JOBS_FRESH, client => readMonthlyReputationReportsForPassport(
          client, subjectId, this.env.MONTHLY_REPUTATION_SNAPSHOT_RULES,
        ))
        : { state: 'unavailable', reasonCode: 'approval_unavailable', reports: [] };
      const [
        posts,
        comments,
        follows,
        reactions,
        blocks,
        mutes,
        bookmarks,
        customFeeds,
        submittedFlags,
        media,
        provenance,
        contributions,
        reputationEvents,
        reputationProfile,
        userActivity,
        submittedAppeals,
        reviewerQualification,
        appealAssignments,
        appealVotes,
        appealAdjudications,
        appealOutcomes,
        appealOutcomeEffects,
        accountabilitySignals,
        notificationPreferences,
        notificationDevices,
        betaCases,
        betaFeedback,
      ] = await Promise.all([
        query(this.env.DB_JOBS_FRESH, `SELECT id, body, declared_creation_mode, visibility, moderation_state, geo_scope, place_id, published_at, created_at FROM content.posts WHERE author_id = $1 ORDER BY created_at`, [subjectId]),
        query(this.env.DB_JOBS_FRESH, `SELECT id, post_id, parent_id, body, moderation_state, created_at FROM content.comments WHERE author_id = $1 ORDER BY created_at`, [subjectId]),
        query(this.env.DB_JOBS_FRESH, `SELECT follower_id, followed_id, created_at FROM social.follows WHERE follower_id = $1 OR followed_id = $1 ORDER BY created_at`, [subjectId]),
        query(this.env.DB_JOBS_FRESH, `SELECT user_id, post_id, reaction_type, created_at FROM social.reactions WHERE user_id = $1 ORDER BY created_at`, [subjectId]),
        query(this.env.DB_JOBS_FRESH, `SELECT blocker_id, blocked_id, created_at FROM social.blocks WHERE blocker_id = $1 OR blocked_id = $1 ORDER BY created_at`, [subjectId]),
        query(this.env.DB_JOBS_FRESH, `SELECT muter_id, muted_id, created_at FROM social.mutes WHERE muter_id = $1 OR muted_id = $1 ORDER BY created_at`, [subjectId]),
        query(this.env.DB_JOBS_FRESH, `SELECT user_id, post_id, created_at FROM social.bookmarks WHERE user_id = $1 ORDER BY created_at`, [subjectId]),
        query(this.env.DB_PRIVACY_FRESH,
          `SELECT feed.id, feed.name, feed.created_at,
                  COALESCE((
                    SELECT jsonb_agg(jsonb_build_object('id', feed_rule.id, 'rule', feed_rule.rule, 'createdAt', feed_rule.created_at)
                                     ORDER BY feed_rule.created_at, feed_rule.id)
                    FROM social.custom_feed_rules feed_rule
                    WHERE feed_rule.feed_id = feed.id
                  ), '[]'::jsonb) AS rules
             FROM social.custom_feeds feed
            WHERE feed.user_id = $1
            ORDER BY feed.created_at, feed.id`,
          [subjectId]),
        query(this.env.DB_PRIVACY_FRESH,
          `SELECT id, content_type, content_id, reason_code, created_at
             FROM moderation.content_flags
            WHERE reporter_id = $1
            ORDER BY created_at, id`,
          [subjectId]),
        query(this.env.DB_JOBS_FRESH, `SELECT id, object_key, content_type, byte_size, sha256, state, created_at, deleted_at FROM media.objects WHERE owner_id = $1 ORDER BY created_at`, [subjectId]),
        query(this.env.DB_JOBS_FRESH, `SELECT content_id, declared_creation_mode, detected_content_class, detector_provider, detector_model_version, policy_version, appeal_state, final_decision, created_at FROM trust.provenance_events WHERE author_id = $1 ORDER BY created_at`, [subjectId]),
        query(this.env.DB_JOBS_FRESH, `SELECT content_id, human_authorship_eligibility, quality_signal, source_signal, behaviour_signal, policy_version, points_delta, reversal_reference, created_at FROM trust.human_contribution_events WHERE subject_user_id = $1 ORDER BY created_at`, [subjectId]),
        query(this.env.DB_JOBS_FRESH, `SELECT id, content_id, event_type, pillar, impact, source_event_id, moderation_decision_id, appeal_id, status, effective_at, expires_at, explanation_code, visibility, policy_version, points_delta, reversal_reference, created_at FROM trust.reputation_events WHERE subject_user_id = $1 ORDER BY created_at`, [subjectId]),
        query(this.env.DB_JOBS_FRESH, `SELECT user_id, policy_version, current_level, total_score, accountability_score, contribution_score, conduct_score, sourcing_score, authenticity_score, review_reliability_score, active_days, active_weeks, qualifying_human_contributions, promotion_blockers, status, evaluated_at, updated_at FROM trust.reputation_profiles WHERE user_id = $1`, [subjectId]),
        query(this.env.DB_JOBS_FRESH, `SELECT id, user_id, actor_user_id, event_type, category, source, source_event_id, correlation_id, title, explanation, result, reason_code, policy_version, object_type, object_id, reputation_effect, appealable, metadata, retention_class, retention_until, created_at FROM trust.user_activity_events WHERE user_id = $1 ORDER BY created_at, id`, [subjectId]),
        query(this.env.DB_JOBS_FRESH, `SELECT id, case_id, state, risk_class, policy_version, expires_at, reviewer_panel_result_at, adjudicated_at, created_at, resolved_at FROM moderation.appeals WHERE appellant_id = $1 ORDER BY created_at`, [subjectId]),
        query(this.env.DB_JOBS_FRESH, `SELECT user_id, state, policy_version, trained_at, suspended_at, reason_code, updated_at FROM moderation.reviewer_qualifications WHERE user_id = $1`, [subjectId]),
        query(this.env.DB_JOBS_FRESH, `SELECT id, appeal_id, assignment_ordinal, level_snapshot, qualification_snapshot, vote_weight_snapshot, state, conflict_checked, policy_version, assigned_at, recused_at FROM moderation.appeal_assignments WHERE reviewer_id = $1 ORDER BY assigned_at`, [subjectId]),
        query(this.env.DB_JOBS_FRESH, `SELECT id, appeal_id, reviewer_id, decision, level_snapshot, qualification_snapshot, vote_weight_snapshot, policy_version, locked_at FROM moderation.appeal_review_votes WHERE reviewer_id = $1 ORDER BY locked_at`, [subjectId]),
        query(this.env.DB_JOBS_FRESH, `SELECT id, appeal_id, adjudicator_id, adjudicator_role, trained_snapshot, decision, reason_code, policy_version, created_at FROM moderation.appeal_adjudications WHERE adjudicator_id = $1 ORDER BY created_at`, [subjectId]),
        query(this.env.DB_JOBS_FRESH, `SELECT o.appeal_id, o.risk_class, o.reviewer_panel_decision, o.final_decision, o.completed_reviewers, o.total_weight, o.overturn_weight, o.uphold_weight, o.winning_share, o.required_adjudicators, o.state, o.policy_version, o.evaluated_at, o.resolved_at FROM moderation.appeal_outcomes o JOIN moderation.appeals a ON a.id = o.appeal_id WHERE a.appellant_id = $1 ORDER BY o.evaluated_at`, [subjectId]),
        query(this.env.DB_JOBS_FRESH, `SELECT e.id, e.appeal_id, e.effect_type, e.target_type, e.target_id, e.source_event_id, e.applied_at FROM moderation.appeal_outcome_effects e JOIN moderation.appeals a ON a.id = e.appeal_id WHERE a.appellant_id = $1 ORDER BY e.applied_at`, [subjectId]),
        query(this.env.DB_JOBS_FRESH, `SELECT id, signal_type, signal_value, policy_version, created_at FROM trust.accountability_signals WHERE user_id = $1 ORDER BY created_at`, [subjectId]),
        query(this.env.DB_JOBS_FRESH, `SELECT email_enabled, push_enabled, replies_enabled, moderation_enabled, rewards_enabled, updated_at FROM feed.notification_preferences WHERE user_id = $1`, [subjectId]),
        query(this.env.DB_JOBS_FRESH, `SELECT id, platform, active, created_at, revoked_at FROM feed.notification_devices WHERE user_id = $1 ORDER BY created_at`, [subjectId]),
        query(this.env.DB_JOBS_FRESH, `SELECT case_id, state, consent_version, review_state, created_at, updated_at, expires_at, result->>'finding' AS finding, result->'advisory'->>'status' AS advisory_status FROM moderation.authenticity_beta WHERE owner_id = $1 AND deleted_at IS NULL ORDER BY created_at`, [subjectId]),
        query(this.env.DB_JOBS_FRESH, `SELECT f.id, f.case_id, f.kind, f.message, f.policy_version, f.created_at FROM moderation.authenticity_beta_feedback f JOIN moderation.authenticity_beta b ON b.case_id=f.case_id WHERE b.owner_id=$1 AND b.deleted_at IS NULL ORDER BY f.created_at`, [subjectId]),
      ]);
      const passport = buildPrivacyDataPassport({
        generatedAt: new Date().toISOString(),
        profile: exportedIdentity,
        privateProfile: privateIdentity.privateProfile,
        contactEmail: privateIdentity.contactEmail,
        consentRecords: consentRecords.rows,
        entitlement: entitlement.rows[0] ?? null,
        rewardRedemptions: rewardRedemptions.rows,
        accountEvents: accountEvents.rows,
        posts: posts.rows,
        comments: comments.rows,
        follows: follows.rows,
        reactions: reactions.rows,
        blocks: blocks.rows,
        mutes: mutes.rows,
        bookmarks: bookmarks.rows,
        customFeeds: customFeeds.rows,
        submittedFlags: submittedFlags.rows,
        media: media.rows,
        provenance: provenance.rows,
        humanContribution: contributions.rows,
        reputationProfile: reputationProfile.rows[0] ?? null,
        reputationEvents: reputationEvents.rows,
        monthlyReputationReports,
        accountabilitySignals: accountabilitySignals.rows,
        notificationPreferences: notificationPreferences.rows[0] ?? null,
        notificationDevices: notificationDevices.rows,
        authenticityBeta: { cases: betaCases.rows, feedback: betaFeedback.rows, trainingConsent: false, publicationEligible: false },
        activity: userActivity.rows,
        submittedAppeals: submittedAppeals.rows,
        reviewerQualification: reviewerQualification.rows[0] ?? null,
        appealAssignments: appealAssignments.rows,
        appealVotes: appealVotes.rows,
        appealAdjudications: appealAdjudications.rows,
        appealOutcomes: appealOutcomes.rows,
        appealOutcomeEffects: appealOutcomeEffects.rows,
        subjectDataLocations: locations.rows,
      });
      const supportFeedback = await exportSupportFeedbackForPrivacy(this.env, requestId, subjectId);
      const accountActivityMeasurement = await activityMeasurementPrivacyExport(this.env.DB_PRIVACY_FRESH, requestId, subjectId);
      const contributionFeedback = await transaction(this.env.DB_JOBS_FRESH, client => exportContributionFeedback(client, subjectId));
      return Object.freeze({ ...passport, accountActivityMeasurement, contributionFeedback, ...(supportFeedback === undefined ? {} : { supportFeedback }) });
    });

    const completion = await step.do('store-export-and-complete-request', async () => {
      const {objectKey, packageHash, version} = await prepareExportPublication(
        this.env.DB_PRIVACY_FRESH, exportsBucket, this.env.ERASURE_RECOVERY, this.env.PRIVATE_EXPORT_RETAIN_ORIGINALS === 'true',
        subjectId, requestId, new TextEncoder().encode(JSON.stringify(passport)),
      );
      const activityEventId = await transaction(this.env.DB_PRIVACY_FRESH, async (client) => {
        const state = await lockExportPublication(client, subjectId, requestId);
        if (state !== 'completed' && version) {
          const reservation = await client.query(`UPDATE privacy.export_manifests SET expires_at=clock_timestamp()+interval '7 days'
            WHERE request_id=$1 AND object_key=$2 AND package_hash=$3 AND expires_at>clock_timestamp() RETURNING id`,
          [requestId,objectKey,packageHash]);
          if (reservation.rowCount !== 1) throw new Error('privacy_export_manifest_unreconciled');
        } else if (state !== 'completed') await client.query(
          `INSERT INTO privacy.export_manifests (id, request_id, object_key, package_hash, expires_at)
           VALUES ($1, $2, $3, $4, now() + interval '7 days')
           ON CONFLICT (request_id, object_key) DO NOTHING`,
          [uuidv7(), requestId, objectKey, packageHash],
        );
        await client.query(`UPDATE privacy.requests SET state = 'completed', completed_at = COALESCE(completed_at, now()) WHERE id = $1`, [requestId]);
        await client.query(`INSERT INTO privacy.request_events (id, request_id, event_type, metadata)
          SELECT $1, $2, 'completed', $3::jsonb
           WHERE NOT EXISTS (SELECT 1 FROM privacy.request_events WHERE request_id = $2 AND event_type = 'completed')`, [uuidv7(), requestId, JSON.stringify({ objectKey, packageHash, version })]);
        const activity = await recordUserActivity(client, {
          id: uuidv7(), userId: subjectId,
          eventType: 'privacy.export_generated', category: 'privacy', source: 'workflow',
          sourceEventId: requestId, correlationId: requestId,
          title: 'Data export is ready',
          explanation: 'Your requested data export has been generated and is available for the configured retention period.',
          result: 'succeeded', policyVersion: ACTIVITY_POLICY_VERSION,
          objectType: 'privacy_request', objectId: requestId, reputationEffect: 'none', appealable: false,
          retentionClass: 'security', metadata: { requestType: 'export', requestState: 'completed' },
          createdAt: new Date().toISOString(),
        });
        return activity.id;
      });
      return { packageHash, activityEventId };
    });
    await step.do('record-export-outcome', async () => {
      await transaction(this.env.DB_JOBS_FRESH, (client) => insertPreferenceAwareNotification(client, {
        recipientId: subjectId, notificationType: 'privacy.export_ready', entityId: requestId,
        sourceEventId: requestId, policyVersion: ACTIVITY_POLICY_VERSION,
        preferenceClass: 'always', activityEventId: completion.activityEventId,
      }));
      return true;
    });
    return { subjectId, state: 'completed' };
  }
}

export class RetentionCleanupWorkflow extends WorkflowEntrypoint<Env, { runId: string }> {
  async run(event: WorkflowEvent<{ runId: string }>, step: WorkflowStep): Promise<{ runId: string; redactedPosts: number; deletedMedia: number; expiredActivityEvents: number; expiredAccountEvents: number; expiredSystemAuditEvents: number; expiredRateLimitWindows: number; expiredIdempotencyTombstones: number; expiredWaitlistSignups: number; expiredSupportRecords: number }> {
    const securityAuditRetention = securityAuditRetentionPlan();
    await step.do('purge-expired-account-activity', () => activityMeasurementRetentionCleanup(this.env.DB_PRIVACY_FRESH));
    const securityRetentionInterval = `${securityAuditRetention.retentionDays} days`;
    const expiredActivityEvents = await step.do('purge-expired-user-activity', async () => {
      const result = await query<{ id: string }>(this.env.DB_PRIVACY_FRESH,
        `DELETE FROM trust.user_activity_events activity
          WHERE activity.retention_until <= now()
            AND NOT EXISTS (
              SELECT 1 FROM privacy.legal_holds hold
               WHERE hold.subject_id = activity.user_id AND hold.active
            )
          RETURNING activity.id`);
      return result.rowCount ?? 0;
    });
    const expiredAccountEvents = await step.do('purge-expired-account-events', async () => {
      const result = await query<{ id: string }>(this.env.DB_PRIVACY_FRESH,
        `DELETE FROM identity.account_events account_event
          WHERE account_event.created_at < now() - $1::interval
            AND NOT EXISTS (
              SELECT 1 FROM privacy.legal_holds hold
               WHERE hold.subject_id = account_event.user_id AND hold.active
            )
          RETURNING account_event.id`,
        [securityRetentionInterval]);
      return result.rowCount ?? 0;
    });
    const expiredSystemAuditEvents = await step.do('purge-expired-system-audit-events', async () => {
      const result = await query<{ id: string }>(this.env.DB_PRIVACY_FRESH,
        `DELETE FROM system.audit_events audit_event
          WHERE audit_event.created_at < now() - $1::interval
            AND NOT EXISTS (
              SELECT 1 FROM privacy.legal_holds hold
               WHERE hold.active
                 AND (
                   hold.subject_id = audit_event.actor_id
                   OR (audit_event.target_type = 'user' AND audit_event.target_id = hold.subject_id)
                   OR (audit_event.action LIKE 'support.%' AND hold.subject_id::text IN
                     (audit_event.metadata->>'subjectId', audit_event.metadata->>'actorId'))
                 )
            )
          RETURNING audit_event.id`,
        [securityRetentionInterval]);
      return result.rowCount ?? 0;
    });
    const expiredRateLimitWindows = await step.do('purge-expired-rate-limit-windows', async () => {
      const result = await query<{ scope: string }>(this.env.DB_JOBS_FRESH,
        `DELETE FROM system.rate_limit_windows
          WHERE window_started_at < date_trunc('day', now()) - interval '2 days'
          RETURNING scope`);
      return result.rowCount ?? 0;
    });
    const expiredIdempotencyTombstones = await step.do('purge-anonymized-idempotency-tombstones', async () => {
      const result = await query<{ scope: string }>(this.env.DB_PRIVACY_FRESH,
        `DELETE FROM system.idempotency_keys
          WHERE actor_id IS NULL
            AND COALESCE(response ->> 'state', '') <> 'completed'
            AND created_at < now() - interval '30 days'
          RETURNING scope`);
      return result.rowCount ?? 0;
    });
    const expiredWaitlistSignups = await step.do('purge-expired-waitlist-signups', async () => {
      const result = await query<{ id: string }>(this.env.DB_PRIVACY_FRESH,
        `DELETE FROM marketing.waitlist_signups
          WHERE purge_after <= now()
            AND retention_hold = false
          RETURNING id`);
      const deleted = result.rowCount ?? 0;
      logEvent({
        service: 'lythaus-jobs',
        event: 'waitlist.retention_purged',
        runId: event.payload.runId,
        deleted,
      });
      return deleted;
    });
    const expiredSupportRecords = await step.do('purge-expired-support-feedback', async () => {
      if (!await supportFeedbackPrivacyIsReady(this.env.DB_PRIVACY_FRESH)) return 0;
      const policy = configuredSupportFeedbackPolicy(this.env);
      const result = await transaction(this.env.DB_PRIVACY_FRESH, client => retainSupportBatch(client, policy));
      return result.scrubbedRecords;
    });
    const candidates = await step.do('find-retention-candidates', async () => {
      const result = await query<{ user_id: string; content_type: string; retention_period: string }>(this.env.DB_PRIVACY_FRESH,
        `SELECT user_id, content_type, retention_period::text FROM privacy.retention_rules ORDER BY created_at LIMIT 100`);
      return result.rows;
    });
    let redactedPosts = 0;
    let deletedMedia = 0;
    for (const [index, candidate] of candidates.entries()) {
      const result = await step.do(`apply-retention-${index}`, async () => {
        const hold = await query(this.env.DB_PRIVACY_FRESH, `SELECT 1 FROM privacy.legal_holds WHERE subject_id = $1 AND active LIMIT 1`, [candidate.user_id]);
        const plan = retentionCleanupPlan(hold.rowCount !== 0, candidate.content_type);
        if (plan === 'skip') return { posts: 0, media: 0 };
        if (plan === 'redact_posts') {
          const redactedPosts = await transaction(this.env.DB_JOBS_FRESH, async (client) => {
            const updated = await client.query<{ id: string }>(
              `UPDATE content.posts SET body = '[retention policy]', visibility = 'private', moderation_state = 'blocked', published_at = NULL, updated_at = now()
                WHERE author_id = $1 AND created_at < now() - $2::interval AND body <> '[retention policy]' RETURNING id`,
              [candidate.user_id, candidate.retention_period],
            );
            if (updated.rowCount !== 0) await client.query(
              `INSERT INTO system.audit_events (id, action, target_type, reason_code, correlation_id, metadata) VALUES ($1, 'retention.posts_redacted', 'user', 'RETENTION_POLICY', $2, $3::jsonb)`,
              [uuidv7(), event.payload.runId, JSON.stringify({ subjectId: candidate.user_id, count: updated.rowCount })],
            );
            return updated.rowCount ?? 0;
          });
          return { posts: redactedPosts, media: 0 };
        }
        if (plan === 'delete_media') {
          await purgeSubjectAlpha(this.env, candidate.user_id, candidate.retention_period);
          const beta = await query(this.env.DB_JOBS_FRESH, `SELECT case_id FROM moderation.authenticity_beta
            WHERE owner_id=$1 AND purged_at IS NULL AND created_at<now()-$2::interval LIMIT 1`, [candidate.user_id,candidate.retention_period]);
          if (beta.rowCount) {
            await tombstoneBetaCases(this.env.DB_JOBS_FRESH,candidate.user_id,null,candidate.retention_period);
            if (await purgeBetaMedia(this.env.DB_JOBS_FRESH,this.env.MEDIA_QUARANTINE,candidate.user_id,this.env.ERASURE_RECOVERY)) throw new Error('beta_purge_pending');
          }
          const objects = await query<{ id: string; object_key: string; byte_size: number }>(this.env.DB_JOBS_FRESH,
            `SELECT id, object_key, byte_size FROM media.objects WHERE owner_id = $1 AND created_at < now() - $2::interval AND deleted_at IS NULL`,
            [candidate.user_id, candidate.retention_period]);
          if (!this.env.MEDIA_APPROVED) throw new Error('media_purge_not_configured');
          for (const object of objects.rows) await deleteUnheldObject(this.env, mediaStorage(object.object_key), candidate.user_id, object.object_key);
          const deletedMedia = await transaction(this.env.DB_JOBS_FRESH, async (client) => {
            await client.query('SELECT status FROM trust.lock_reputation_subject($1::uuid)', [candidate.user_id]);
            await checkHoldAfterSubjectLock(client, candidate.user_id);
            let deletedCount = 0;
            for (const object of objects.rows) {
              const updated = await client.query(
                `UPDATE media.objects SET state = 'deleted', deleted_at = COALESCE(deleted_at, now()) WHERE id = $1 AND deleted_at IS NULL`,
                [object.id],
              );
              if (updated.rowCount === 0) continue;
              deletedCount += 1;
              await client.query(
                `UPDATE media.storage_ledger SET bytes_approved = greatest(bytes_approved - $1, 0), object_count = greatest(object_count - 1, 0), last_reconciled_at = now() WHERE user_id = $2`,
                [object.byte_size, candidate.user_id],
              );
            }
            if (deletedCount !== 0) await client.query(
              `INSERT INTO system.audit_events (id, action, target_type, reason_code, correlation_id, metadata) VALUES ($1, 'retention.media_deleted', 'user', 'RETENTION_POLICY', $2, $3::jsonb)`,
              [uuidv7(), event.payload.runId, JSON.stringify({ subjectId: candidate.user_id, count: deletedCount })],
            );
            return deletedCount;
          });
          return { posts: 0, media: deletedMedia };
        }
        return { posts: 0, media: 0 };
      });
      redactedPosts += result.posts;
      deletedMedia += result.media;
    }
    return { runId: event.payload.runId, redactedPosts, deletedMedia, expiredActivityEvents, expiredAccountEvents, expiredSystemAuditEvents, expiredRateLimitWindows, expiredIdempotencyTombstones, expiredWaitlistSignups, expiredSupportRecords };
  }
}

export class AppealLifecycleWorkflow extends WorkflowEntrypoint<Env, { appealId: string }> {
  async run(event: WorkflowEvent<{ appealId: string }>, step: WorkflowStep): Promise<{ appealId: string; state: string }> {
    const appealId = event.payload.appealId;
    if (!this.env.APPEAL_ASSIGNMENT_SECRET || this.env.APPEAL_ASSIGNMENT_SECRET.length < 32) {
      throw new Error('appeal_assignment_secret_not_configured');
    }

    let lifecycle = { state: 'waiting_reviewer_pool', expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString() };
    for (let attempt = 1; attempt <= 7; attempt += 1) {
      lifecycle = await step.do(`assign-reviewers-${attempt}`, async () => transaction(this.env.DB_JOBS_FRESH, async (client) => {
        const appeal = await client.query<{
          state: string;
          risk_class: string;
          policy_version: string;
          appellant_id: string;
          case_id: string;
          expires_at: string;
        }>(
          `SELECT state, risk_class, policy_version, appellant_id, case_id, expires_at
             FROM moderation.appeals
            WHERE id = $1
            FOR UPDATE`,
          [appealId],
        );
        const row = appeal.rows[0];
        if (!row) throw new Error('appeal_not_found');
        if (row.state !== 'open') return { state: row.state, expiresAt: row.expires_at };
        if (row.policy_version !== APPEAL_POLICY.version) throw new Error('appeal_policy_version_unsupported');
        if (row.risk_class !== 'standard' && row.risk_class !== 'high') throw new Error('appeal_risk_class_invalid');
        await client.query(
          `INSERT INTO moderation.appeal_outcomes
             (appeal_id, risk_class, completed_reviewers, total_weight, overturn_weight, uphold_weight,
              winning_share, required_adjudicators, state, policy_version)
           VALUES ($1, $2, 0, 0, 0, 0, 0, $3, 'pending_quorum', $4)
           ON CONFLICT (appeal_id) DO NOTHING`,
          [appealId, row.risk_class,
            row.risk_class === 'high' ? APPEAL_POLICY.highRiskAdjudicatorsRequired : APPEAL_POLICY.standardAdjudicatorsRequired,
            APPEAL_POLICY.version],
        );
        const existing = await client.query<{ count: string }>(
          `SELECT count(*)::text AS count
             FROM moderation.appeal_assignments
            WHERE appeal_id = $1 AND state IN ('assigned', 'voted')`,
          [appealId],
        );
        if (Number(existing.rows[0]?.count ?? 0) >= APPEAL_POLICY.reviewerCount) {
          return { state: 'reviewers_assigned', expiresAt: row.expires_at };
        }

        const candidates = await client.query<{
          user_id: string;
          current_level: number;
          conflict: boolean;
        }>(
          `SELECT qualification.user_id,
                  COALESCE(profile.current_level, 0)::integer AS current_level,
                  (
                    EXISTS (
                      SELECT 1 FROM moderation.decisions decision
                       WHERE decision.case_id = $2 AND decision.decided_by = qualification.user_id
                    )
                    OR EXISTS (
                      SELECT 1 FROM social.blocks block
                       WHERE (block.blocker_id = qualification.user_id AND block.blocked_id = $3)
                          OR (block.blocker_id = $3 AND block.blocked_id = qualification.user_id)
                    )
                    OR EXISTS (
                      SELECT 1 FROM social.follows follow
                       WHERE (follow.follower_id = qualification.user_id AND follow.followed_id = $3)
                          OR (follow.follower_id = $3 AND follow.followed_id = qualification.user_id)
                    )
                  ) AS conflict
             FROM moderation.reviewer_qualifications qualification
             JOIN identity.users reviewer ON reviewer.id = qualification.user_id AND reviewer.status = 'active'
             LEFT JOIN trust.reputation_profiles profile ON profile.user_id = qualification.user_id
            WHERE qualification.state = 'trained'
              AND qualification.user_id <> $3
              AND COALESCE(profile.status, 'active') = 'active'
              AND NOT EXISTS (
                SELECT 1 FROM moderation.appeal_assignments assigned
                 WHERE assigned.appeal_id = $1 AND assigned.reviewer_id = qualification.user_id
              )
            ORDER BY qualification.user_id
            LIMIT 250`,
          [appealId, row.case_id, row.appellant_id],
        );
        const pool: AppealReviewerCandidate[] = candidates.rows.map((candidate) => ({
          userId: candidate.user_id,
          level: Math.max(0, Math.min(5, Number(candidate.current_level))) as AppealReviewerCandidate['level'],
          qualification: 'trained',
          assignmentEligible: true,
          conflict: candidate.conflict,
        }));
        const eligibleCount = pool.filter((candidate) => !candidate.conflict).length;
        if (eligibleCount < APPEAL_POLICY.reviewerCount) {
          return { state: 'waiting_reviewer_pool', expiresAt: row.expires_at };
        }
        const assignments = await selectAppealReviewers({
          appealId,
          appellantId: row.appellant_id,
          assignmentSeed: this.env.APPEAL_ASSIGNMENT_SECRET as string,
          candidates: pool,
        });
        for (const [index, assignment] of assignments.entries()) {
          const assignmentId = uuidv7();
          const rankHash = await sha256Hex(`${appealId}:${this.env.APPEAL_ASSIGNMENT_SECRET}:${assignment.reviewerId}`);
          await client.query(
            `INSERT INTO moderation.appeal_assignments
               (id, appeal_id, reviewer_id, assignment_ordinal, level_snapshot,
                qualification_snapshot, vote_weight_snapshot, conflict_checked,
                random_rank_hash, policy_version)
             VALUES ($1, $2, $3, $4, $5, $6, $7, true, $8, $9)
             ON CONFLICT (appeal_id, reviewer_id) DO NOTHING`,
            [assignmentId, appealId, assignment.reviewerId, index + 1, assignment.levelSnapshot,
              assignment.qualificationSnapshot, assignment.voteWeightSnapshot, rankHash, assignment.policyVersion],
          );
          const activity = await recordUserActivity(client, {
            id: uuidv7(), userId: assignment.reviewerId,
            eventType: 'appeals.reviewer_assignment_changed', category: 'appeals', source: 'workflow',
            sourceEventId: assignmentId, correlationId: appealId,
            title: 'Appeal review assigned',
            explanation: 'You were independently selected for a time-limited trained reviewer-panel appeal.',
            result: 'pending', policyVersion: assignment.policyVersion,
            objectType: 'appeal', objectId: appealId, reputationEffect: 'none', appealable: false,
            retentionClass: 'moderation', metadata: { appealState: 'assigned', riskClass: row.risk_class },
            createdAt: new Date().toISOString(),
          });
          await insertPreferenceAwareNotification(client, {
            recipientId: assignment.reviewerId,
            notificationType: 'appeals.reviewer_assigned',
            entityId: appealId,
            sourceEventId: assignmentId,
            policyVersion: assignment.policyVersion,
            preferenceClass: 'moderation',
            activityEventId: activity.id,
          });
        }
        return { state: 'reviewers_assigned', expiresAt: row.expires_at };
      }));
      if (lifecycle.state !== 'waiting_reviewer_pool') break;
      if (attempt < 7) await step.sleep(`wait-for-reviewer-pool-${attempt}`, '24 hours');
    }

    if (lifecycle.state !== 'open' && lifecycle.state !== 'resolved' && lifecycle.state !== 'expired') {
      const expiryTime = Date.parse(lifecycle.expiresAt);
      if (Number.isFinite(expiryTime) && expiryTime > Date.now()) {
        await step.sleepUntil('await-appeal-expiry', expiryTime);
      }
    }
    const state = await step.do('expire-unresolved-appeal', async () => transaction(this.env.DB_JOBS_FRESH, async (client) => {
      const appeal = await client.query<{ state: string; appellant_id: string; risk_class: string }>(
        `SELECT state, appellant_id, risk_class FROM moderation.appeals WHERE id = $1 FOR UPDATE`, [appealId]);
      const row = appeal.rows[0];
      if (!row) throw new Error('appeal_not_found');
      if (row.state !== 'open') return row.state;
      await client.query(`UPDATE moderation.appeals SET state = 'expired', resolved_at = now() WHERE id = $1`, [appealId]);
      await client.query(`UPDATE moderation.appeal_assignments SET state = 'expired' WHERE appeal_id = $1 AND state = 'assigned'`, [appealId]);
      await client.query(
        `UPDATE moderation.appeal_outcomes
            SET state = 'no_consensus', evaluated_at = now()
          WHERE appeal_id = $1 AND state <> 'resolved'`,
        [appealId],
      );
      const activity = await recordUserActivity(client, {
        id: uuidv7(), userId: row.appellant_id,
        eventType: 'appeals.appeal_resolved', category: 'appeals', source: 'workflow',
        sourceEventId: appealId, correlationId: appealId,
        title: 'Appeal review expired',
        explanation: 'The appeal window closed without the required complete governance outcome.',
        result: 'withheld', reasonCode: 'APPEAL_REVIEW_EXPIRED', policyVersion: APPEAL_POLICY.version,
        objectType: 'appeal', objectId: appealId, reputationEffect: 'none', appealable: false,
        retentionClass: 'moderation', metadata: { appealState: 'expired', riskClass: row.risk_class, outcome: 'no_consensus' },
        createdAt: new Date().toISOString(),
      });
      await insertPreferenceAwareNotification(client, {
        recipientId: row.appellant_id,
        notificationType: 'appeals.appeal_expired',
        entityId: appealId,
        sourceEventId: appealId,
        policyVersion: APPEAL_POLICY.version,
        preferenceClass: 'moderation',
        activityEventId: activity.id,
      });
      return 'expired';
    }));
    return { appealId, state };
  }
}

export class BackupValidationWorkflow extends WorkflowEntrypoint<Env, { runId: string }> {
  async run(event: WorkflowEvent<{ runId: string }>, step: WorkflowStep): Promise<{ runId: string; state: string }> {
    const runId = event.payload.runId;
    const database = await step.do('verify-database-capabilities', async () => {
      const extensions = await query<{ extname: string }>(this.env.DB_PRIVACY_FRESH,
        `SELECT extname FROM pg_extension WHERE extname IN ('pgcrypto', 'pg_trgm', 'unaccent') ORDER BY extname`);
      const required = ['pgcrypto', 'pg_trgm', 'unaccent'];
      const present = new Set(extensions.rows.map((row) => row.extname));
      const missing = required.filter((name) => !present.has(name));
      if (missing.length) throw new Error(`backup_capability_extensions_missing:${missing.join(',')}`);
      const schemaObjects = await query<{ count: string }>(this.env.DB_PRIVACY_FRESH,
        `SELECT count(*)::text AS count
           FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname IN ('identity', 'content', 'social', 'feed', 'moderation', 'privacy', 'trust', 'media', 'editorial', 'system')
            AND c.relkind IN ('r', 'p', 'v', 'm')`);
      if (Number(schemaObjects.rows[0]?.count ?? 0) < 76) throw new Error('backup_schema_objects_missing');
      return { extensions: required, schemaObjectCount: Number(schemaObjects.rows[0]?.count ?? 0) };
    });

    await step.do('record-backup-validation', async () => {
      await query(this.env.DB_PRIVACY_FRESH,
        `INSERT INTO system.audit_events (id, action, target_type, target_id, reason_code, correlation_id, metadata)
         SELECT $1, 'backup.schema_validation.completed', 'backup', NULL, 'SCHEMA_RECONSTRUCTION_CHECK', $2, $3::jsonb
          WHERE NOT EXISTS (
            SELECT 1 FROM system.audit_events
             WHERE action = 'backup.schema_validation.completed'
               AND correlation_id = $2
          )`,
        [uuidv7(), runId, JSON.stringify({ runId, ...database })]);
      return true;
    });
    return { runId, state: 'completed' };
  }
}
