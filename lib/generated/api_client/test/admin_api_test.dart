import 'package:test/test.dart';
import 'package:lythaus_api_client/lythaus_api_client.dart';


/// tests for AdminApi
void main() {
  final instance = LythausApiClient().getAdminApi();

  group(AdminApi, () {
    // Check owner account-support access
    //
    // Requires verified Cloudflare Access and an active owner membership joined to an active owner account. Returns no account records. Every lookup and history request checks authorization independently.
    //
    //Future<AccountSupportAccess> adminAccountSupportAccess() async
    test('test adminAccountSupportAccess', () async {
      // TODO
    });

    // Read partial recorded account history
    //
    // Owner-only, audited read with an allowed Origin and a reason code. Unions recorded account, activity and target-user audit events. Returns safe event codes and timestamps, excluding metadata and private content. Identity account events have no recorded correlation IDs. Missing storage, query or audit evidence returns unavailable rather than an empty success. Filters and pagination are in a bounded JSON body; URL parameters are rejected. This operation changes only the support audit, not account state.
    //
    //Future<AccountSupportHistoryResponse> adminAccountSupportHistory(String userId, AccountSupportHistoryRequest accountSupportHistoryRequest) async
    test('test adminAccountSupportHistory', () async {
      // TODO
    });

    // Read minimum account state by exact email
    //
    // Owner-only read, using an exact trimmed and case-normalized email. Email is accepted only in a bounded JSON body, never a URL parameter. Requires an allowed Origin and a reason code. An audit must commit before disclosure. Ambiguous matches disclose no account state. Passwords, tokens, reset links, email values and private content are excluded. This operation changes only the support audit, not account state.
    //
    //Future<AccountSupportLookupResponse> adminAccountSupportLookup(AccountSupportLookupRequest accountSupportLookupRequest) async
    test('test adminAccountSupportLookup', () async {
      // TODO
    });

    // Read bounded owner-only consenting-cohort activity metrics
    //
    // Verified Access, current active owner membership, existing rate limit and committed audit are mandatory. Completed UTC days only; cohorts must have continuous consent throughout each window. Nonconsenting and pre-cutover populations are not reconstructed. Quiet requires observed prior-30-day activity and no recent-30-day activity with complete 60-day coverage. No raw dates or identities; no unmatched contributor ratios. Disabled, zero-cohort, stale, capped and missing coverage states do not become measured zero.
    //
    //Future<ActivitySummary> adminActivityMeasurement() async
    test('test adminActivityMeasurement', () async {
      // TODO
    });

    // Record a trained editorial appeal adjudication
    //
    // This never auto-resolves an appeal. The shared governance policy evaluates the independently assigned reviewer quorum and then requires one trained adjudicator for standard risk or two for high risk. The outcome is applied only when the returned status is resolved.
    //
    //Future<AppealAdjudicationResponse> adminAppealsAdjudicate(String origin, String appealId, AppealAdjudicationRequest appealAdjudicationRequest) async
    test('test adminAppealsAdjudicate', () async {
      // TODO
    });

    // List pending appeal adjudications
    //
    // Editorial, administrator, and owner roles may list independent appeals awaiting adjudication. Only trained editorial adjudicators may record an adjudication.
    //
    //Future<PendingAppealAdjudicationList> adminAppealsPendingAdjudicationList() async
    test('test adminAppealsPendingAdjudicationList', () async {
      // TODO
    });

    // Read live authentication summary
    //
    //Future<AdminAuthSummary> adminAuthSummary() async
    test('test adminAuthSummary', () async {
      // TODO
    });

    // Resume bounded unfinished work
    //
    // Private, non-enforcing beta. Responses are no-store. Polling never starts inference.
    //
    //Future<BetaActionResponse> adminAuthenticityBetaRetry(String caseId, BetaFeedback betaFeedback) async
    test('test adminAuthenticityBetaRetry', () async {
      // TODO
    });

    // Record a versioned non-enforcing review
    //
    // Private, non-enforcing beta. Responses are no-store. Polling never starts inference.
    //
    //Future<BetaActionResponse> adminAuthenticityBetaReview(String caseId, BetaFeedback betaFeedback) async
    test('test adminAuthenticityBetaReview', () async {
      // TODO
    });

    // Read frozen evidence for safe triage
    //
    // Active conflict-free moderation staff only. No ballots or live tally. Restricted material requires a separately approved specialist route and is refused by this endpoint.
    //
    //Future<CommunityAppealTriageEvidence> adminCommunityAppealsEvidence(String appealId) async
    test('test adminCommunityAppealsEvidence', () async {
      // TODO
    });

    // List appeals awaiting safe triage or accountable follow-up
    //
    //Future<CommunityAppealTriageQueue> adminCommunityAppealsQueue() async
    test('test adminCommunityAppealsQueue', () async {
      // TODO
    });

    // Freeze a safe review packet or restrict a submitted appeal
    //
    // Active conflict-free moderation staff provide a safe text rendition and rule context. The review clock starts here. Requires approved rules and the active feature flag. This operation cannot alter a community outcome or reopen a triaged packet.
    //
    //Future<CommunityAppealTriageResponse> adminCommunityAppealsTriage(String appealId, CommunityAppealTriageRequest communityAppealTriageRequest) async
    test('test adminCommunityAppealsTriage', () async {
      // TODO
    });

    // Publish an editorial News Board entry
    //
    //Future<EditorialPublicationResponse> adminEditorialPublicationsCreate(String origin, EditorialPublicationCreate editorialPublicationCreate) async
    test('test adminEditorialPublicationsCreate', () async {
      // TODO
    });

    // Read transactional email health
    //
    // Provider lifecycle is reported from canonical relay state; unavailable lifecycle evidence is surfaced as unknown.
    //
    //Future<AdminEmailHealth> adminEmailHealth() async
    test('test adminEmailHealth', () async {
      // TODO
    });

    // Check admin Worker health
    //
    //Future<AdminHealth> adminHealth() async
    test('test adminHealth', () async {
      // TODO
    });

    // Clear a legal hold
    //
    //Future<LegalHoldResponse> adminLegalHoldsClear(String origin, String holdId, { BuiltMap<String, JsonObject> requestBody }) async
    test('test adminLegalHoldsClear', () async {
      // TODO
    });

    // Place a legal hold
    //
    //Future<LegalHoldResponse> adminLegalHoldsCreate(String origin, LegalHoldCreate legalHoldCreate) async
    test('test adminLegalHoldsCreate', () async {
      // TODO
    });

    // List active and released legal holds
    //
    //Future<AdminItems> adminLegalHoldsList() async
    test('test adminLegalHoldsList', () async {
      // TODO
    });

    // Reopen a resolved moderation case for review
    //
    // Reopens only a currently resolved case when both the expected state and its exact composite revision match. The transition appends an audit event and puts current content under review; posts are excluded from public feeds until a subsequent moderation decision restores eligibility. Profile re-review remains unavailable under the canonical admin grants.
    //
    //Future<ModerationRereviewResponse> adminModerationCaseRereview(String origin, String caseId, ModerationRereviewRequest moderationRereviewRequest) async
    test('test adminModerationCaseRereview', () async {
      // TODO
    });

    // List moderation cases
    //
    // Each resolved item includes a `revision` token containing its exact `resolvedAt` timestamp, `sourceEventId`, and latest `decisionId`. Use that token with the re-review operation to compare-and-set the case back into review. Each item also includes reviewCycleId, null until the first re-review; copy its current value to expectedReviewCycleId on decisions. When report context is enabled each case also includes reportReasons (distinct concern categories), reportedThrough (the last pending report timestamp in UTC, or null), and flag_count counts distinct reporters.
    //
    //Future<AdminItems> adminModerationCasesList() async
    test('test adminModerationCasesList', () async {
      // TODO
    });

    // Apply a moderation decision
    //
    //Future<ModerationDecisionResponse> adminModerationDecision(String origin, String caseId, ModerationDecisionRequest moderationDecisionRequest) async
    test('test adminModerationDecision', () async {
      // TODO
    });

    // Record a scoped contextual contribution review
    //
    // Requires a verified Cloudflare Access JWT, active owner, administrator, or moderator membership authorised for this review, and an allowed Origin. The handler binds the reviewer to the current comment, thread and parent revisions. Actor identity and rules version come from server context. evidenceReference is a caller-supplied bounded opaque string stored as supplied; the API does not validate its target or sensitivity. Do not include raw content or secrets; this value is omitted from the response. The request cannot submit points. The route remains unavailable until its separate configuration and collection gates are enabled.
    //
    //Future<MonthlyContextReviewResponse> adminMonthlyContextReview(String commentId, MonthlyContextReviewRequest monthlyContextReviewRequest) async
    test('test adminMonthlyContextReview', () async {
      // TODO
    });

    // Read bounded owner-only community aggregates
    //
    // Verified Access, current active owner membership and account, existing rate limits and a committed audit are required. No user identities or content are returned. UTC half-open calendar windows compare matching elapsed prior periods only. Current retained visibility and deletion state apply to both windows. Table populations above the bounded snapshot cap are unavailable, not partial totals. Empty post cohorts have no ratio. No provider polling, billing estimate or payment inference is enabled.
    //
    //Future<AdminOverview> adminOverview({ String period }) async
    test('test adminOverview', () async {
      // TODO
    });

    // List privacy requests
    //
    //Future<AdminItems> adminPrivacyRequestsList() async
    test('test adminPrivacyRequestsList', () async {
      // TODO
    });

    // Inspect aggregate observations during a human review
    //
    //Future<AdminReportContext200Response> adminReportContext(String caseId) async
    test('test adminReportContext', () async {
      // TODO
    });

    // Close the reviewed reports without changing visibility or reputation
    //
    //Future<AdminReportsReviewed200Response> adminReportsReviewed(String caseId, String origin, AdminReportsReviewedRequest adminReportsReviewedRequest) async
    test('test adminReportsReviewed', () async {
      // TODO
    });

    // Set reviewer qualification state
    //
    // Compatibility method for the idempotent qualification update. Reviewer training remains separate from reputation level.
    //
    //Future<ReviewerQualificationResponse> adminReviewerQualificationCreate(String origin, String reviewerId, ReviewerQualificationUpdateRequest reviewerQualificationUpdateRequest) async
    test('test adminReviewerQualificationCreate', () async {
      // TODO
    });

    // Idempotently set reviewer qualification state
    //
    //Future<ReviewerQualificationResponse> adminReviewerQualificationUpdate(String origin, String reviewerId, ReviewerQualificationUpdateRequest reviewerQualificationUpdateRequest) async
    test('test adminReviewerQualificationUpdate', () async {
      // TODO
    });

    // Request controlled account deletion
    //
    //Future<AdminUserDeletionResponse> adminUserDelete(String userId, String idempotencyKey, AdminMutationConfirmation adminMutationConfirmation) async
    test('test adminUserDelete', () async {
      // TODO
    });

    // Read a user and account activity
    //
    //Future<AdminUserDetail200Response> adminUserDetail(String userId) async
    test('test adminUserDetail', () async {
      // TODO
    });

    // Invite a new email account
    //
    //Future<AdminUserMutationResponse> adminUserInvite(AdminUserInvite adminUserInvite) async
    test('test adminUserInvite', () async {
      // TODO
    });

    // Edit a user profile
    //
    //Future<AdminUserMutationResponse> adminUserProfilePatch(String userId, AdminUserProfilePatch adminUserProfilePatch) async
    test('test adminUserProfilePatch', () async {
      // TODO
    });

    // Request a new verification message
    //
    //Future adminUserResendVerification(String userId, AdminMutationConfirmation adminMutationConfirmation) async
    test('test adminUserResendVerification', () async {
      // TODO
    });

    // Revoke all active sessions
    //
    //Future adminUserRevokeSessions(String userId, AdminMutationConfirmation adminMutationConfirmation) async
    test('test adminUserRevokeSessions', () async {
      // TODO
    });

    // List users with keyset pagination
    //
    //Future<AdminUserPage> adminUsersList({ String q, String status, String source_, DateTime createdAfter, DateTime createdBefore, String cursor, int limit }) async
    test('test adminUsersList', () async {
      // TODO
    });

    // Update account status
    //
    //Future<AccountStatusResponse> adminUsersStatusUpdate(String origin, String userId, AccountStatusUpdate accountStatusUpdate) async
    test('test adminUsersStatusUpdate', () async {
      // TODO
    });

    // Update subscription tier
    //
    //Future<AccountTierResponse> adminUsersTierUpdate(String origin, String userId, AccountTierUpdate accountTierUpdate) async
    test('test adminUsersTierUpdate', () async {
      // TODO
    });

    // Add one waitlist contact without sending an invitation
    //
    // In the invitation-only app, the designated owner submits one email address from the Admin origin with reasonCode set to OWNER_WAITLIST_ADD and confirmation set to ADD WAITLIST. The server sets source to owner and rejects the optional legacy source and consentVersion fields. Saving a contact creates no account and sends no email. Confirm the recipient separately with adminWaitlistInvite.
    //
    //Future<WaitlistStatusResponse> adminWaitlistCreate(AdminWaitlistCreate adminWaitlistCreate) async
    test('test adminWaitlistCreate', () async {
      // TODO
    });

    // Retire a waitlist signup
    //
    //Future<WaitlistStatusResponse> adminWaitlistDelete(String waitlistId, String idempotencyKey, AdminMutationConfirmation adminMutationConfirmation) async
    test('test adminWaitlistDelete', () async {
      // TODO
    });

    // Send a one-time signup invitation to a waitlist entry
    //
    // Administrator and owner roles may queue a one-time email-bound signup invitation for an eligible waiting entry. Provider acceptance advances the waitlist state; queue submission does not prove inbox delivery.
    //
    //Future<AdminWaitlistInvite202Response> adminWaitlistInvite(String waitlistId, String idempotencyKey, AdminWaitlistInviteRequest adminWaitlistInviteRequest) async
    test('test adminWaitlistInvite', () async {
      // TODO
    });

    // List invitation waitlist contacts
    //
    // Administrator-only PII access. Every successful view is written to the admin audit log.
    //
    //Future<WaitlistAdminResponse> adminWaitlistList({ String cursor, int limit }) async
    test('test adminWaitlistList', () async {
      // TODO
    });

    // Edit a waitlist signup
    //
    // The source may be updated independently. A requested status transition requires manual status updates to be enabled and sends no invitation.
    //
    //Future<WaitlistStatusResponse> adminWaitlistPatch(String waitlistId, AdminWaitlistPatch adminWaitlistPatch) async
    test('test adminWaitlistPatch', () async {
      // TODO
    });

    // Set a waitlist retention hold
    //
    // Administrator and owner roles may set or release a retention hold. The response contains no email or encrypted-email fields.
    //
    //Future<WaitlistRetentionHoldResponse> adminWaitlistRetentionHoldUpdate(String waitlistId, WaitlistRetentionHoldUpdate waitlistRetentionHoldUpdate) async
    test('test adminWaitlistRetentionHoldUpdate', () async {
      // TODO
    });

    // Update a waitlist signup status
    //
    // An authorized administrator can record an allowed manual transition with its reason and confirmation before the invitation rollout. This action sends no email. Once the invitation system owns status, manual changes return waitlist_status_managed.
    //
    //Future<WaitlistStatusResponse> adminWaitlistStatusUpdate(String waitlistId, WaitlistStatusUpdate waitlistStatusUpdate) async
    test('test adminWaitlistStatusUpdate', () async {
      // TODO
    });

    // Read audited diagnostics and review history
    //
    // Private, non-enforcing beta. Responses are no-store. Polling never starts inference.
    //
    //Future<BetaAdminCase> getAdminAuthenticityBetaCase(String caseId) async
    test('test getAdminAuthenticityBetaCase', () async {
      // TODO
    });

    // Read the audited private display derivative
    //
    // Private, non-enforcing beta. Responses are no-store. Polling never starts inference.
    //
    //Future<Uint8List> getAdminAuthenticityBetaImage(String caseId) async
    test('test getAdminAuthenticityBetaImage', () async {
      // TODO
    });

    // Read private alpha diagnostics
    //
    //Future<AlphaAdminCase> getAdminAuthenticityPrivateAlphaCase(String caseId) async
    test('test getAdminAuthenticityPrivateAlphaCase', () async {
      // TODO
    });

    // Read a quarantined private alpha image
    //
    //Future getAdminAuthenticityPrivateAlphaImage(String caseId) async
    test('test getAdminAuthenticityPrivateAlphaImage', () async {
      // TODO
    });

    // List private beta review cases
    //
    // Private, non-enforcing beta. Responses are no-store. Polling never starts inference.
    //
    //Future<BetaCaseList> listAdminAuthenticityBetaCases() async
    test('test listAdminAuthenticityBetaCases', () async {
      // TODO
    });

    // List private alpha cases for authorized administrators
    //
    //Future<AlphaAdminCaseList> listAdminAuthenticityPrivateAlphaCases() async
    test('test listAdminAuthenticityPrivateAlphaCases', () async {
      // TODO
    });

    // List companies awaiting review and active accounts
    //
    //Future listCompanyReviews() async
    test('test listCompanyReviews', () async {
      // TODO
    });

    // List admin audit events
    //
    //Future<AdminItems> productIntegrityAdminAuditList() async
    test('test productIntegrityAdminAuditList', () async {
      // TODO
    });

    // Search users
    //
    //Future<AdminItems> productIntegrityAdminUsersSearch(String q) async
    test('test productIntegrityAdminUsersSearch', () async {
      // TODO
    });

    // Request one bounded explanation of eligible persisted evidence
    //
    // Privileged, audited request. Requires supported successful SAFE evidence and selective escalation, an unconsumed adviser attempt, a current lease/admission budget and unexpired case. Uses the existing outbox. Does not rerun SAFE or Safety, change the deterministic finding, or publish content.
    //
    //Future<BetaActionResponse> requestAdminAuthenticityBetaAdvice(String caseId, BetaFeedback betaFeedback) async
    test('test requestAdminAuthenticityBetaAdvice', () async {
      // TODO
    });

    // Request one bounded private alpha explanation
    //
    //Future<AlphaAction> requestAdminAuthenticityPrivateAlphaAdvice(String caseId, AlphaFeedback alphaFeedback) async
    test('test requestAdminAuthenticityPrivateAlphaAdvice', () async {
      // TODO
    });

    // Record an administrator private alpha review
    //
    //Future<AlphaAction> reviewAdminAuthenticityPrivateAlphaCase(String caseId, AlphaFeedback alphaFeedback) async
    test('test reviewAdminAuthenticityPrivateAlphaCase', () async {
      // TODO
    });

    // Verify, decline or suspend a company
    //
    //Future reviewCompany(String origin, ReviewCompanyRequest reviewCompanyRequest) async
    test('test reviewCompany', () async {
      // TODO
    });

  });
}
