import { useCallback, useEffect, useRef, useState } from 'react';
import { adminRequest } from '../api/adminApi.js';
import { formatDateTime } from '../utils/formatters.js';
import LythButton from '../components/LythButton.jsx';
import LythCard from '../components/LythCard.jsx';
import LythInput from '../components/LythInput.jsx';
import PageLayout from '../components/PageLayout.jsx';

const invitationsOnly = import.meta.env.VITE_INVITATIONS_ONLY === 'true';
const emptyFilters = { q: '', status: '', source: '', createdAfter: '', createdBefore: '' };

const WAITLIST_GUIDE = {
  title: 'Handling waitlist data',
  summary: 'This list contains private email addresses for Lythaus invitations.',
  items: [
    'Email search matches the complete address exactly and checks no more than 1,000 contacts after the selected filters.',
    'Do not copy email addresses into tickets, chat, or operational logs.',
    'Every successful view and mutation is recorded in the administrator audit trail.',
    ...(invitationsOnly ? [
      'Add person saves one address. Send code is a separate step.',
      'Confirm the selected address to send one code. Nobody else on the list gets an invitation.',
      'A code is tied to the email address and can only be used once. Reissue an expired code from the same row.'
    ] : [
      'Unsubscribe records a retention-aware purge request; an active hold blocks purge.',
      'Existing-account checks use the owner-only support lookup and never merge identities.'
    ])
  ],
  footnote: 'Cloudflare Access authentication and administrator membership are enforced by the admin API.'
};

function Waitlist() {
  const [items, setItems] = useState([]);
  const [summary, setSummary] = useState({ totalWaiting: null, last7Days: null, last24Hours: null });
  const [inviteFeatureEnabled, setInviteFeatureEnabled] = useState(false);
  const [manualStatusEnabled, setManualStatusEnabled] = useState(false);
  const [nextCursor, setNextCursor] = useState(null);
  const [filters, setFilters] = useState(emptyFilters);
  const [appliedFilters, setAppliedFilters] = useState(emptyFilters);
  const [contactEmail, setContactEmail] = useState(null);
  const [contactError, setContactError] = useState('');
  const savingContact = useRef(false);
  const inviteReview = useRef(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [actionMessage, setActionMessage] = useState('');
  const [updatingId, setUpdatingId] = useState(null);
  const [supportAccess, setSupportAccess] = useState('checking');
  const [linkedAccounts, setLinkedAccounts] = useState({});
  const [linkLookupBusyId, setLinkLookupBusyId] = useState(null);
  const [pendingAction, setPendingAction] = useState(null);
  const [reasonCode, setReasonCode] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [editSource, setEditSource] = useState('');
  const [newEntry, setNewEntry] = useState({ email: '', source: 'keeper', reasonCode: '', confirmation: '' });
  const listRequestId = useRef(0);
  const paginationFocusPending = useRef(false);
  const listRef = useRef(null);

  const clearPrivateState = useCallback((status) => {
    setPendingAction(null);
    setContactEmail(null);
    setContactError('');
    setActionMessage('');
    setFilters(emptyFilters);
    setAppliedFilters(emptyFilters);
    setLinkedAccounts({});
    setItems([]);
    setNextCursor(null);
    setInviteFeatureEnabled(false);
    setSummary({ totalWaiting: null, last7Days: null, last24Hours: null });
    setError(status === 403 ? 'Administrator access is required to view waitlist contacts.' : 'Sign in through approved admin access to view waitlist contacts.');
  }, []);

  const loadWaitlist = useCallback(async ({ cursor = null, append = false, criteria = filters } = {}) => {
    setPendingAction(null);
    setReasonCode('');
    setConfirmation('');
    const requestId = ++listRequestId.current;
    if (append) setLoadingMore(true);
    else { setLoading(true); setLoadingMore(false); }
    if (!append) { setLinkedAccounts({}); setAppliedFilters({ ...criteria }); }
    setError('');
    try {
      const response = await adminRequest('waitlist', { query: { ...criteria, limit: 50, cursor } });
      if (requestId !== listRequestId.current) return;
      if (!response || !Array.isArray(response.items) || !response.summary) throw new Error('invalid_waitlist_response');
      setItems((current) => append ? [...current, ...response.items] : response.items);
      setInviteFeatureEnabled(response.inviteFeatureEnabled === true);
      const legacyApi = response.manualStatusEnabled === undefined && response.inviteFeatureEnabled === undefined;
      setManualStatusEnabled(response.inviteFeatureEnabled !== true && (legacyApi || response.manualStatusEnabled === true));
      setSummary({ totalWaiting: Number(response.summary.totalWaiting ?? 0), last7Days: Number(response.summary.last7Days ?? 0), last24Hours: Number(response.summary.last24Hours ?? 0) });
      setNextCursor(response.nextCursor || null);
      return response;
    } catch (requestError) {
      if (requestId !== listRequestId.current) return;
      if (requestError.status === 401 || requestError.status === 403) {
        clearPrivateState(requestError.status);
      } else if (requestError.payload?.error === 'waitlist_search_limit_exceeded') {
        setItems([]); setNextCursor(null);
        setError('This exact-email search reached the 1,000-contact scan limit. Narrow the status, source, or date filters and try again.');
      } else {
        if (!append) { setItems([]); setNextCursor(null); setInviteFeatureEnabled(false); }
        setError('Waitlist data could not be loaded.');
      }
    } finally {
      if (requestId === listRequestId.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, [filters, clearPrivateState]);

  useEffect(() => {
    loadWaitlist();
    return () => { listRequestId.current += 1; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (loadingMore || !paginationFocusPending.current) return;
    paginationFocusPending.current = false;
    if (!nextCursor) listRef.current?.focus();
  }, [loadingMore, nextCursor]);

  useEffect(() => {
    if (pendingAction?.requestId) inviteReview.current?.focus();
  }, [pendingAction]);

  useEffect(() => {
    if (invitationsOnly) return;
    let active = true;
    adminRequest('account-support/access').then((response) => {
      if (active) setSupportAccess(response?.available === true ? 'ready' : 'unavailable');
    }).catch((requestError) => {
      if (active) setSupportAccess(requestError.status === 403 ? 'denied' : 'unavailable');
    });
    return () => { active = false; };
  }, []);

  const checkAccountLink = async (item) => {
    if (supportAccess !== 'ready') return;
    setLinkLookupBusyId(item.id);
    setLinkedAccounts((current) => ({ ...current, [item.id]: { state: 'checking' } }));
    try {
      const response = await adminRequest('account-support/lookup', {
        method: 'POST', body: { email: item.email, reasonCode: 'SUPPORT_REQUEST' },
      });
      setLinkedAccounts((current) => ({ ...current, [item.id]: {
        state: response?.state,
        status: response?.state === 'found' ? response.account?.status : null,
      } }));
    } catch (requestError) {
      if (requestError.status === 401 || requestError.status === 403) setSupportAccess('denied');
      setLinkedAccounts((current) => ({ ...current, [item.id]: { state: 'unavailable' } }));
    } finally {
      setLinkLookupBusyId(null);
    }
  };

  const beginAction = (item, operation, expected) => {
    setContactEmail(null);
    const issuing = invitationsOnly && operation === 'invite';
    setPendingAction({ item, operation, expected, requestId: issuing ? idempotencyKey() : null });
    setReasonCode(issuing ? 'OWNER_INVITATION' : '');
    setConfirmation(issuing ? expected : '');
    setEditSource(item.source || '');
    setActionMessage('');
  };

  const confirmAction = async () => {
    if (!pendingAction || updatingId) return;
    const { item, operation, expected } = pendingAction;
    const normalizedReason = reasonCode.trim().toUpperCase();
    if (!/^[A-Z0-9_.:-]{2,80}$/.test(normalizedReason) || confirmation.trim() !== expected) {
      setActionMessage(`Enter a stable reason code and type ${expected} to confirm.`);
      return;
    }
    setUpdatingId(item.id);
    setActionMessage('');
    let resultMessage = 'Action recorded.';
    try {
      if (operation === 'status') {
        const response = await adminRequest(`waitlist/${encodeURIComponent(item.id)}/status`, { method: 'POST', body: { status: item.nextStatus, reasonCode: normalizedReason, confirmation } });
        setItems((current) => current.map((entry) => entry.id === item.id ? { ...entry, status: response.status } : entry));
      } else if (operation === 'invite') {
        const response = await adminRequest(`waitlist/${encodeURIComponent(item.id)}/invite`, {
          method: 'POST', body: { reasonCode: normalizedReason, confirmation }, headers: { 'Idempotency-Key': pendingAction.requestId ?? idempotencyKey() },
        });
        setItems((current) => current.map((entry) => entry.id === item.id ? { ...entry, inviteDeliveryState: response.deliveryState } : entry));
        resultMessage = invitationsOnly ? 'Invitation queued. Refresh to check delivery.' : 'Invitation queued. Waitlist status changes only after provider acceptance.';
      } else if (operation === 'hold') {
        const response = await adminRequest(`waitlist/${encodeURIComponent(item.id)}/retention-hold`, { method: 'POST', body: { active: item.nextActive, reasonCode: normalizedReason, confirmation } });
        setItems((current) => current.map((entry) => entry.id === item.id ? { ...entry, retentionHold: response.retentionHold } : entry));
      } else if (operation === 'edit') {
        const response = await adminRequest(`waitlist/${encodeURIComponent(item.id)}`, { method: 'PATCH', body: { source: editSource, reasonCode: normalizedReason, confirmation } });
        setItems((current) => current.map((entry) => entry.id === item.id ? { ...entry, source: response.source } : entry));
      } else {
        const response = await adminRequest(`waitlist/${encodeURIComponent(item.id)}`, { method: 'DELETE', body: { reasonCode: normalizedReason, confirmation }, headers: { 'Idempotency-Key': idempotencyKey() } });
        setItems((current) => current.filter((entry) => entry.id !== item.id));
        setLinkedAccounts((current) => { const next = { ...current }; delete next[item.id]; return next; });
        resultMessage = response?.purgeBlockedByRetentionHold
          ? 'Unsubscribed. Purge is blocked by the active retention hold.'
          : 'Unsubscribed. A retention-aware purge request was recorded.';
      }
      setPendingAction(null);
      setActionMessage(resultMessage);
      setUpdatingId(null);
    } catch (requestError) {
      if (requestError.status === 401 || requestError.status === 403) {
        clearPrivateState(requestError.status);
        setReasonCode('');
        setConfirmation('');
        setUpdatingId(null);
        return;
      }
      setActionMessage('The waitlist action could not be completed.');
      setUpdatingId(null);
    }
  };

  const updateFilter = (patch) => {
    setPendingAction(null);
    setReasonCode('');
    setConfirmation('');
    setFilters((current) => ({ ...current, ...patch }));
  };

  const addContact = async (event) => {
    event.preventDefault();
    if (savingContact.current || updatingId || loading || loadingMore || !contactEmail?.trim()) return;
    savingContact.current = true;
    setUpdatingId('add');
    setContactError('');
    setActionMessage('');
    try {
      const created = await adminRequest('waitlist', {
        method: 'POST',
        body: { email: contactEmail.trim(), reasonCode: 'OWNER_WAITLIST_ADD', confirmation: 'ADD WAITLIST' }
      });
      if (!created?.id || created.status !== 'waiting' || created.source !== 'owner') throw new Error('unconfirmed');
      setContactEmail(null);
      setFilters(emptyFilters);
      const refreshed = await loadWaitlist({ criteria: emptyFilters });
      const saved = refreshed?.items.find(item => item.id === created.id);
      if (refreshed?.inviteFeatureEnabled === true && saved?.status === 'waiting' && saved.source === 'owner' && !saved.retentionHold &&
          saved.inviteDeliveryState === 'not_invited' &&
          saved.email === contactEmail.normalize('NFKC').trim().toLowerCase()) {
        beginAction(saved, 'invite', `SEND WAITLIST INVITE ${saved.id}`);
      }
      setActionMessage('Added to the waitlist. No email has been sent.');
    } catch (requestError) {
      if (requestError.status === 401 || requestError.status === 403) {
        clearPrivateState(requestError.status);
        return;
      }
      const code = requestError.payload?.error;
      setContactError(code === 'waitlist_duplicate' ? 'This address is already on the list. Check its current status before sending a code.'
        : code === 'user_email_exists' ? 'This address already has an account or invitation. No new entry was added.'
          : code === 'invalid_email' ? 'Enter one valid email address.'
            : 'We couldn’t confirm the addition. Refresh and check the list before trying again.');
    } finally {
      savingContact.current = false;
      setUpdatingId(null);
    }
  };

  const submitNewEntry = async (event) => {
    event.preventDefault();
    const normalizedReason = newEntry.reasonCode.trim().toUpperCase();
    if (!/^[A-Z0-9_.:-]{2,80}$/.test(normalizedReason) || newEntry.confirmation.trim() !== 'ADD WAITLIST') {
      setActionMessage('Enter a stable reason code and type ADD WAITLIST to confirm.');
      return;
    }
    try {
      await adminRequest('waitlist', { method: 'POST', body: { email: newEntry.email, source: newEntry.source, reasonCode: normalizedReason, confirmation: newEntry.confirmation } });
      setNewEntry({ email: '', source: 'keeper', reasonCode: '', confirmation: '' });
      setActionMessage('Waitlist entry added.');
      await loadWaitlist();
    } catch {
      setActionMessage('The waitlist entry could not be added.');
    }
  };

  return (
    <PageLayout title="Waitlist" subtitle="Choose who receives an invitation code. Joining the waitlist never sends one automatically." guide={WAITLIST_GUIDE} className={invitationsOnly ? 'waitlist-page waitlist-invitations' : 'waitlist-page'} headerActions={<>
      <LythButton variant="ghost" onClick={() => loadWaitlist()} disabled={loading || Boolean(updatingId)}>{error ? 'Retry' : 'Refresh'}</LythButton>
      {invitationsOnly && inviteFeatureEnabled && <LythButton id="waitlist-add-person" onClick={() => {
        setContactEmail(''); setContactError(''); setActionMessage(''); setPendingAction(null);
      }} aria-expanded={contactEmail !== null} disabled={contactEmail !== null || loading || loadingMore || Boolean(updatingId)}>Add person</LythButton>}
    </>}>
      {invitationsOnly && inviteFeatureEnabled && contactEmail !== null && (
        <LythCard variant="panel" className="waitlist-add">
          <form onSubmit={addContact} aria-label="Add a person to the waitlist">
            <label htmlFor="waitlist-contact">Email address</label>
            <p id="waitlist-add-help" className="muted">Add someone who wants an invitation. You’ll review the address before sending a code.</p>
            <div className="form-row">
              <LythInput id="waitlist-contact" type="email" autoComplete="off" autoCapitalize="none" spellCheck={false}
                autoFocus required maxLength={320} aria-describedby="waitlist-add-help" value={contactEmail}
                onChange={event => { setContactEmail(event.target.value); setContactError(''); }} disabled={Boolean(updatingId)} />
              <LythButton type="submit" disabled={Boolean(updatingId) || loading || loadingMore}>
                {updatingId === 'add' ? 'Adding…' : 'Add to waitlist'}
              </LythButton>
              <LythButton variant="ghost" disabled={Boolean(updatingId)} onClick={() => {
                setContactEmail(null); setContactError(''); requestAnimationFrame(() => document.getElementById('waitlist-add-person')?.focus());
              }}>Cancel</LythButton>
            </div>
            {contactError && <p role="alert" className="notice error">{contactError}</p>}
          </form>
        </LythCard>
      )}
      <div className="waitlist-summary-grid" aria-label="Waitlist summary">
        <LythCard variant="panel" className="waitlist-summary-card"><span>Waiting</span><strong>{metric(summary.totalWaiting)}</strong></LythCard>
        <LythCard variant="panel" className="waitlist-summary-card"><span>Joined in the last 7 days</span><strong>{metric(summary.last7Days)}</strong></LythCard>
        <LythCard variant="panel" className="waitlist-summary-card"><span>Joined in the last 24 hours</span><strong>{metric(summary.last24Hours)}</strong></LythCard>
      </div>

      <LythCard variant="panel">
        <p className="muted">{invitationsOnly ? 'Search by full email address or browse the list. Select Send invite and check the address before you send the code.' : 'Email search is exact. Account-link checks are owner-only, read-only, and never merge identities.'}</p>
        <form className="form-row waitlist-filters" onSubmit={(event) => { event.preventDefault(); if (!updatingId) loadWaitlist(); }}>
          <LythInput type="email" aria-label="Search waitlist by exact email" value={filters.q} onChange={(event) => updateFilter({ q: event.target.value })} placeholder="Exact email address" />
          <select className={invitationsOnly ? 'lyth-input' : undefined} aria-label="Filter waitlist status" value={filters.status} onChange={(event) => updateFilter({ status: event.target.value })}><option value="">All statuses</option><option value="waiting">Waiting</option><option value="invited">Invited</option><option value="converted">Converted</option><option value="unsubscribed">Unsubscribed</option></select>
          <LythInput aria-label="Filter waitlist by source" value={filters.source} onChange={(event) => updateFilter({ source: event.target.value })} placeholder="Source" />
          <LythInput type="datetime-local" aria-label="Waitlist created after" value={filters.createdAfter} onChange={(event) => updateFilter({ createdAfter: event.target.value })} />
          <LythInput type="datetime-local" aria-label="Waitlist created before" value={filters.createdBefore} onChange={(event) => updateFilter({ createdBefore: event.target.value })} />
          <LythButton type="submit" disabled={loading || Boolean(updatingId)}>Filter</LythButton>
        </form>
      </LythCard>

      {!invitationsOnly && <>
      <LythCard variant="panel">
        <div className="panel-header"><h2>Add waitlist entry</h2></div>
        <form className="form-row" onSubmit={submitNewEntry}>
          <LythInput type="email" required value={newEntry.email} onChange={(event) => setNewEntry({ ...newEntry, email: event.target.value })} placeholder="Email" />
          <LythInput value={newEntry.source} onChange={(event) => setNewEntry({ ...newEntry, source: event.target.value })} placeholder="Source" />
          <LythInput required value={newEntry.reasonCode} onChange={(event) => setNewEntry({ ...newEntry, reasonCode: event.target.value })} placeholder="Reason code" />
          <LythInput required value={newEntry.confirmation} onChange={(event) => setNewEntry({ ...newEntry, confirmation: event.target.value })} placeholder="Type ADD WAITLIST" />
          <LythButton type="submit">Add</LythButton>
        </form>
      </LythCard>
      </>}

      <LythCard variant="panel" className="waitlist-table-panel">
        {!loading && !error && !inviteFeatureEnabled ? <p className="muted" role="status">Invite sending is disabled until the invitation schema and email flow are enabled.</p> : null}
        {loading ? <p className="waitlist-loading" role="status" aria-live="polite">Loading waitlist...</p> : null}
        {loadingMore ? <p role="status" aria-live="polite">Loading more waitlist contacts...</p> : null}
        {error ? <div className="notice error" role="alert"><strong>{error}</strong><span>Try again. If the problem continues, check the admin API status.</span></div> : null}
        {actionMessage ? <p className="waitlist-action-error" role="status">{actionMessage}</p> : null}
        {!loading && !error && items.length === 0 ? <div className="waitlist-empty"><h2>{hasWaitlistFilters(appliedFilters) ? 'No contacts match these filters' : 'No waitlist signups yet'}</h2><p>{hasWaitlistFilters(appliedFilters) ? 'Try a different exact address or widen the selected filters.' : 'New waitlist requests will appear here.'}</p></div> : null}
        {!loading && !error && items.length > 0 ? <div className="waitlist-table-wrap"><table ref={listRef} className="waitlist-table" aria-label="Waitlist contacts" aria-busy={loadingMore} tabIndex={-1}><thead><tr><th>Email</th><th>Status</th><th>Source</th><th>Joined</th>{!invitationsOnly && <th>Existing account</th>}<th>Actions</th></tr></thead><tbody>{items.map((item) => <tr key={item.id}>
          <td>{item.email}</td><td><span className={`waitlist-status ${String(item.status).toLowerCase()}`}>{item.status}</span><span className="muted">{item.retentionHold ? 'Retention hold active' : ''}</span></td><td data-label="Source">{item.source}</td><td data-label="Joined">{formatDateTime(item.createdAt)}</td>
          {!invitationsOnly && <td><AccountLinkStatus item={item} value={linkedAccounts[item.id]} access={supportAccess} busy={linkLookupBusyId === item.id} onCheck={checkAccountLink} /></td>}
          <td><div className="waitlist-actions">
            {manualStatusEnabled && <select
              aria-label={`Update waitlist status for ${item.email}`}
              value={item.status}
              onChange={(event) => beginAction({ ...item, nextStatus: event.target.value }, 'status', `UPDATE WAITLIST STATUS ${item.id} TO ${event.target.value.toUpperCase()}`)}
              disabled={loading || loadingMore || updatingId === item.id || ['converted', 'unsubscribed'].includes(item.status)}
            >
              <option value={item.status}>{item.status}</option>
              {item.status === 'waiting' && <option value="invited">Invited</option>}
              {['waiting', 'invited'].includes(item.status) && <option value="converted">Converted</option>}
            </select>}
            {pendingAction?.requestId && pendingAction.item.id === item.id
              ? <div className="waitlist-confirmation-summary" ref={inviteReview} tabIndex={-1} role="group" aria-label="Confirm invitation">
                  <p>Send one code to <strong>{item.email}</strong>?</p>
                  <LythButton type="button" onClick={confirmAction} disabled={Boolean(updatingId)}>
                    {updatingId ? 'Sending…' : 'Send code'}
                  </LythButton>
                  <LythButton variant="ghost" type="button" disabled={Boolean(updatingId)} onClick={() => setPendingAction(null)}>Cancel</LythButton>
                </div>
              : ((item.status === 'waiting' && ['not_invited', 'expired', 'failed'].includes(item.inviteDeliveryState || 'not_invited'))
                || (item.status === 'invited' && ['expired', 'failed'].includes(item.inviteDeliveryState))
                || (invitationsOnly && ['waiting','invited'].includes(item.status) && ['delivery_attention','rejected','bounced'].includes(item.inviteDeliveryState)))
                && !item.retentionHold && inviteFeatureEnabled
              ? <LythButton variant="secondary" type="button" onClick={() => beginAction(item, 'invite', `SEND WAITLIST INVITE ${item.id}`)} disabled={contactEmail !== null || loading || loadingMore || Boolean(updatingId)}>{item.inviteDeliveryState === 'not_invited' ? 'Send invite' : 'Reissue invite'}</LythButton>
              : item.status === 'waiting' && !item.retentionHold && !inviteFeatureEnabled
                ? <span className="waitlist-invite-state" aria-label="Invite delivery: feature disabled">Invites disabled</span>
              : <span className={`waitlist-invite-state ${String(item.inviteDeliveryState || 'not_invited').replaceAll('_', '-')}`} aria-label={`Invite delivery: ${item.inviteDeliveryState || 'not invited'}`}>
                {item.inviteDeliveryState === 'provider_accepted' ? 'Email accepted by provider' : item.inviteDeliveryState === 'delivered' ? 'Email delivered' : item.inviteDeliveryState === 'queued' || item.inviteDeliveryState === 'processing' ? 'Invite queued' : item.inviteDeliveryState === 'revoked' ? 'Invite revoked' : ['redeemed', 'converted'].includes(item.inviteDeliveryState) ? 'Invite used' : item.inviteDeliveryState === 'delivery_attention' ? 'Delivery needs review' : item.inviteDeliveryState === 'not_invited' ? 'Not invited' : item.inviteDeliveryState || 'Status unavailable'}
              </span>}
            {!invitationsOnly && <>
            <LythButton variant="ghost" type="button" onClick={() => beginAction({ ...item, nextActive: !item.retentionHold }, 'hold', `${item.retentionHold ? 'RELEASE' : 'PLACE'} RETENTION HOLD ${item.id}`)} disabled={loading || loadingMore || updatingId === item.id}>{item.retentionHold ? 'Release hold' : 'Place hold'}</LythButton>
            <LythButton variant="ghost" type="button" onClick={() => beginAction(item, 'edit', `UPDATE WAITLIST ${item.id}`)} disabled={loading || loadingMore || updatingId === item.id}>Edit source</LythButton>
            <LythButton variant="danger" type="button" onClick={() => beginAction(item, 'delete', `UNSUBSCRIBE AND REQUEST PURGE ${item.id}`)} disabled={loading || loadingMore || updatingId === item.id}>Unsubscribe + request purge</LythButton>
            </>}
          </div></td>
        </tr>)}</tbody></table></div> : null}
        {nextCursor && !loading ? <div className="waitlist-pagination"><LythButton variant="secondary" type="button" aria-label="Load more waitlist contacts" aria-disabled={loadingMore || Boolean(updatingId)} onClick={(event) => {
          if (loadingMore || updatingId) return;
          paginationFocusPending.current = document.activeElement === event.currentTarget;
          loadWaitlist({ cursor: nextCursor, append: true });
        }}>{loadingMore ? 'Loading...' : 'Load more'}</LythButton></div> : null}
      </LythCard>

      {pendingAction && !pendingAction.requestId ? <LythCard variant="panel"><div className="panel-header"><h2>Confirm waitlist action</h2></div><div className="waitlist-confirmation-summary" role="note"><p><strong>Record:</strong> {pendingAction.item.email}</p><p>{waitlistActionSummary(pendingAction, editSource)}</p></div><p>Type <strong>{pendingAction.expected}</strong> to confirm this action.</p><div className="form-row">{pendingAction.operation === 'edit' ? <LythInput aria-label="Waitlist source" value={editSource} onChange={(event) => setEditSource(event.target.value)} placeholder="Source" /> : null}<LythInput aria-label="Waitlist reason code" value={reasonCode} onChange={(event) => setReasonCode(event.target.value)} placeholder="Reason code" /><LythInput aria-label="Waitlist confirmation" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} placeholder={pendingAction.expected} /><LythButton variant="danger" type="button" onClick={confirmAction} disabled={updatingId === pendingAction.item.id}>Confirm</LythButton><LythButton variant="ghost" type="button" onClick={() => { setPendingAction(null); setReasonCode(''); setConfirmation(''); }}>Cancel</LythButton></div></LythCard> : null}
    </PageLayout>
  );
}

function idempotencyKey() {
  return globalThis.crypto?.randomUUID?.() || `keeper-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function hasWaitlistFilters(filters) {
  return Object.values(filters).some(Boolean);
}

function waitlistActionSummary(action, editSource) {
  const { item, operation } = action;
  if (operation === 'status') return `Record the status change from ${item.status} to ${item.nextStatus} without sending email.`;
  if (operation === 'invite') return `Send a one-time, email-bound Lythaus signup code to ${item.email}.${item.inviteDeliveryState && item.inviteDeliveryState !== 'not_invited' ? ' This replacement invalidates the previous code.' : ''} The waitlist will be marked invited only after the email provider accepts the message.`;
  if (operation === 'hold') return `${item.nextActive ? 'Place' : 'Release'} the retention hold for this contact.`;
  if (operation === 'edit') return `Change source from ${item.source || 'none'} to ${editSource || 'none'}.`;
  return `Unsubscribe this contact and record a retention-aware purge request. Current status: ${item.status}; resulting status: unsubscribed. An active retention hold blocks purge; this action does not immediately delete the contact.`;
}

function AccountLinkStatus({ item, value, access, busy, onCheck }) {
  if (value?.state === 'checking' || busy) return <span role="status">Checking...</span>;
  if (value?.state === 'found') return <span>Existing account · {value.status || 'status unavailable'}</span>;
  if (value?.state === 'not_found') return <span>No exact account match</span>;
  if (value?.state === 'ambiguous') return <span>Conflicting account records · no link returned</span>;
  if (value?.state === 'unavailable') return <span>Account link could not be checked</span>;
  if (access === 'ready') return <LythButton variant="ghost" type="button" onClick={() => onCheck(item)} aria-label={`Check existing account for ${item.email}`}>Check account link</LythButton>;
  if (access === 'checking') return <span>Checking owner access...</span>;
  if (access === 'denied') return <span>Owner-only lookup</span>;
  return <span>Account lookup unavailable</span>;
}

function metric(value) {
  if (value === null || value === undefined || value === '') return 'Unknown';
  return Number.isFinite(Number(value)) ? Number(value) : 'Unknown';
}

export default Waitlist;
