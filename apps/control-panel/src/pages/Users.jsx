import { useCallback, useEffect, useRef, useState } from 'react';
import { adminRequest } from '../api/adminApi.js';
import { formatDateTime } from '../utils/formatters.js';
import LythButton from '../components/LythButton.jsx';
import LythCard from '../components/LythCard.jsx';
import LythInput from '../components/LythInput.jsx';
import PageLayout from '../components/PageLayout.jsx';

const USERS_GUIDE = {
  title: 'Keeper account operations',
  summary: 'Review registered account records and apply controlled, reason-coded administrative actions.',
  items: [
    'Search by account id, display name, or handle.',
    'Exact email lookup is owner-only under Account support; this list does not return contact addresses.',
    'Every mutation requires a stable policy reason and typed confirmation.',
    'Profile editing is unavailable because the canonical admin role has no social-profile write permission.'
  ],
  footnote: 'Cloudflare Access and active administrator membership are enforced by the admin API.'
};

const STATUS_OPTIONS = ['', 'active', 'relink_required', 'suspended', 'locked', 'deleted'];

function Users({ inWorkspace = false }) {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [createdAfter, setCreatedAfter] = useState('');
  const [createdBefore, setCreatedBefore] = useState('');
  const [items, setItems] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [action, setAction] = useState(null);
  const [reasonCode, setReasonCode] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [actionMessage, setActionMessage] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [invite, setInvite] = useState({ email: '', displayName: '', handle: '', reasonCode: '', confirmation: '' });
  const [inviteMessage, setInviteMessage] = useState('');
  const listRequestId = useRef(0);
  const detailRequestId = useRef(0);
  const selectedUserRef = useRef(null);
  const accessContextId = useRef(0);
  const actionInFlight = useRef(false);
  const paginationFocusPending = useRef(false);
  const listRef = useRef(null);

  const clearListForAccessDenial = useCallback((message) => {
    listRequestId.current += 1;
    detailRequestId.current += 1;
    selectedUserRef.current = null;
    accessContextId.current += 1;
    setLoading(false);
    setLoadingMore(false);
    setItems([]);
    setNextCursor(null);
    setSelected(null);
    setDetail(null);
    setDetailLoading(false);
    setDetailError('');
    setAction(null);
    setReasonCode('');
    setConfirmation('');
    setActionMessage('');
    setError(message);
  }, []);

  const loadUsers = useCallback(async ({ cursor = null, append = false } = {}) => {
    const requestId = ++listRequestId.current;
    if (append) setLoadingMore(true);
    else { setLoading(true); setLoadingMore(false); }
    setError('');
    try {
      const response = await adminRequest('users', { query: { q: query.trim(), status, createdAfter, createdBefore, limit: 50, cursor } });
      if (requestId !== listRequestId.current) return;
      const received = Array.isArray(response?.items) ? response.items : [];
      setItems((current) => append ? [...current, ...received] : received);
      setNextCursor(response?.nextCursor || null);
    } catch (requestError) {
      if (requestId !== listRequestId.current) return;
      if (requestError.status === 401 || requestError.status === 403) {
        clearListForAccessDenial(requestError.status === 403 ? 'Administrator access is required to view registered accounts.' : 'Sign in through approved admin access to view registered accounts.');
      } else {
        if (!append) { setItems([]); setNextCursor(null); }
        setError('User data could not be loaded.');
      }
    } finally {
      if (requestId === listRequestId.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, [clearListForAccessDenial, createdAfter, createdBefore, query, status]);

  useEffect(() => {
    loadUsers();
    return () => { listRequestId.current += 1; detailRequestId.current += 1; selectedUserRef.current = null; accessContextId.current += 1; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (loadingMore || !paginationFocusPending.current) return;
    paginationFocusPending.current = false;
    if (!nextCursor) listRef.current?.focus();
  }, [loadingMore, nextCursor]);

  const selectUser = async (user, message = '') => {
    const requestId = ++detailRequestId.current;
    selectedUserRef.current = user;
    setSelected(user);
    setDetail(null);
    setDetailLoading(true);
    setDetailError('');
    setAction(null);
    setReasonCode('');
    setConfirmation('');
    setActionMessage(message);
    try {
      const response = await adminRequest(`users/${encodeURIComponent(user.id)}`);
      if (requestId !== detailRequestId.current) return;
      if (response?.user?.id !== user.id || !STATUS_OPTIONS.includes(response.user.status) || !response.user.status) throw new Error('invalid_account_detail');
      setDetail(response.user);
    } catch (requestError) {
      if (requestId !== detailRequestId.current) return;
      if (requestError.status === 401 || requestError.status === 403) {
        clearListForAccessDenial(requestError.status === 403 ? 'Administrator access is required to review this account.' : 'Sign in through approved admin access to review this account.');
      } else {
        setDetailError('Account details could not be loaded.');
      }
    } finally {
      if (requestId === detailRequestId.current) {
        setDetailLoading(false);
      }
    }
  };

  const beginAction = (nextAction) => {
    if (!detail || detailLoading || detailError || actionBusy) return;
    setAction(nextAction);
    setReasonCode('');
    setConfirmation('');
    setActionMessage('');
  };

  const runAction = async () => {
    if (!selected || !action || detail?.id !== selected.id || detailLoading || detailError || actionBusy || actionInFlight.current) return;
    const accountId = selected.id;
    const contextId = accessContextId.current;
    const isCurrentAccount = () => selectedUserRef.current?.id === accountId;
    const isCurrentContext = () => contextId === accessContextId.current;
    const normalizedReason = reasonCode.trim().toUpperCase();
    if (!/^[A-Z0-9_.:-]{2,80}$/.test(normalizedReason)) {
      setActionMessage('A stable policy reason code is required.');
      return;
    }
    const expected = action === 'suspend' ? 'SUSPEND ACCOUNT'
      : action === 'reactivate' ? 'REACTIVATE ACCOUNT'
        : action === 'lock' ? 'LOCK ACCOUNT'
          : action === 'resend' ? 'RESEND VERIFICATION'
            : action === 'revoke' ? 'REVOKE SESSIONS' : `DELETE ${selected.id}`;
    if (confirmation.trim() !== expected) {
      setActionMessage(`Type ${expected} to confirm this action.`);
      return;
    }
    actionInFlight.current = true;
    setActionBusy(true);
    setActionMessage('');
    try {
      if (action === 'resend') {
        await adminRequest(`users/${selected.id}/resend-verification`, { method: 'POST', body: { reasonCode: normalizedReason, confirmation } });
      } else if (action === 'revoke') {
        await adminRequest(`users/${selected.id}/revoke-sessions`, { method: 'POST', body: { reasonCode: normalizedReason, confirmation } });
      } else if (action === 'delete') {
        await adminRequest(`users/${selected.id}`, { method: 'DELETE', body: { reasonCode: normalizedReason, confirmation }, headers: { 'Idempotency-Key': idempotencyKey() } });
      } else {
        const statusValue = action === 'reactivate' ? 'active' : action === 'suspend' ? 'suspended' : 'locked';
        await adminRequest(`users/${selected.id}/status`, { method: 'POST', body: { status: statusValue, reasonCode: normalizedReason, confirmation } });
      }
      if (!isCurrentAccount()) return;
      detailRequestId.current += 1;
      setDetail(null);
      setDetailLoading(true);
      setDetailError('');
      setAction(null);
      setReasonCode('');
      setConfirmation('');
      setActionMessage(isCurrentContext() ? 'Action recorded.' : '');
      if (isCurrentContext()) await loadUsers();
      if (!isCurrentAccount()) return;
      await selectUser(selectedUserRef.current, isCurrentContext() ? 'Action recorded.' : '');
    } catch (requestError) {
      if (!isCurrentAccount()) return;
      if ((requestError.status === 401 || requestError.status === 403) && isCurrentContext()) {
        clearListForAccessDenial(requestError.status === 403 ? 'Administrator access is required to change this account.' : 'Sign in through approved admin access to change this account.');
      } else {
        detailRequestId.current += 1;
        setDetail(null);
        setDetailLoading(false);
        setAction(null);
        setReasonCode('');
        setConfirmation('');
        setDetailError('Account details need to be refreshed.');
        setActionMessage(isCurrentContext() ? 'The requested account action could not be confirmed. Refresh account details before retrying.' : '');
      }
    } finally {
      actionInFlight.current = false;
      setActionBusy(false);
    }
  };

  const submitInvite = async (event) => {
    event.preventDefault();
    setInviteMessage('');
    const normalizedReason = invite.reasonCode.trim().toUpperCase();
    if (!/^[A-Z0-9_.:-]{2,80}$/.test(normalizedReason) || invite.confirmation.trim() !== 'INVITE ACCOUNT') {
      setInviteMessage('Enter a stable reason code and type INVITE ACCOUNT to confirm.');
      return;
    }
    setActionBusy(true);
    try {
      await adminRequest('users', { method: 'POST', body: { email: invite.email, displayName: invite.displayName || undefined, handle: invite.handle || undefined, reasonCode: normalizedReason, confirmation: invite.confirmation } });
      setInvite({ email: '', displayName: '', handle: '', reasonCode: '', confirmation: '' });
      setInviteMessage('Invitation queued for delivery.');
      await loadUsers();
    } catch {
      setInviteMessage('The invitation could not be queued; email delivery may still be pending configuration.');
    } finally {
      setActionBusy(false);
    }
  };

  const submitSearch = (event) => {
    event.preventDefault();
    if (query.includes('@')) {
      clearListForAccessDenial('Exact email lookup is available only in the owner-only Account support tab.');
      return;
    }
    loadUsers();
  };

  return (
    <PageLayout title={inWorkspace ? 'Account administration' : 'Users'} headingLevel={inWorkspace ? 2 : 1} subtitle="Registered accounts across all statuses. Existing administrator and owner permissions apply." guide={USERS_GUIDE}>
      <LythCard variant="panel">
        <div className="panel-header"><h2>Find accounts</h2><LythButton variant="ghost" type="button" onClick={() => loadUsers()} disabled={loading}>{error ? 'Retry' : 'Refresh'}</LythButton></div>
        <p className="muted">This list shows account identity and access state only. Exact email lookup and recorded support history remain owner-only in Account support.</p>
        <form className="form-row" onSubmit={submitSearch}>
          <LythInput type="text" aria-label="Search registered accounts" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search account ID, display name, or handle" />
          <select aria-label="Filter by status" value={status} onChange={(event) => setStatus(event.target.value)}>
            {STATUS_OPTIONS.map((value) => <option key={value} value={value}>{value || 'All statuses'}</option>)}
          </select>
          <LythInput type="datetime-local" aria-label="Created after" value={createdAfter} onChange={(event) => setCreatedAfter(event.target.value)} />
          <LythInput type="datetime-local" aria-label="Created before" value={createdBefore} onChange={(event) => setCreatedBefore(event.target.value)} />
          <LythButton type="submit" disabled={loading}>Search</LythButton>
        </form>
        {error ? <div className="notice error" role="alert">{error}</div> : null}
        {loading ? <p role="status" aria-live="polite">Loading users...</p> : null}
        {loadingMore ? <p role="status" aria-live="polite">Loading more registered accounts...</p> : null}
        {!loading && !error && !items.length ? <div className="empty-state">No registered accounts match these filters.</div> : null}
        {items.length ? (
          <div ref={listRef} className="data-table users-data-table" role="table" aria-label="Registered accounts" aria-busy={loadingMore} tabIndex={-1}>
            <div className="data-row header" role="row"><span role="columnheader">Account</span><span role="columnheader">Status</span><span role="columnheader">Created</span><span role="columnheader">Active sessions</span><span role="columnheader">Plan</span><span role="columnheader">Actions</span></div>
            {items.map((user) => <div key={user.id} className="data-row" role="row">
              <span role="cell"><strong>{user.displayName || user.handle || 'User'}</strong>{user.handle ? <span className="muted">@{user.handle}</span> : null}<span className="muted user-account-id">{user.id}</span></span>
              <span role="cell"><span className={`status-pill ${String(user.status).toLowerCase()}`}>{user.status}</span></span>
              <span role="cell">{formatDateTime(user.createdAt)}</span>
              <span role="cell">{user.currentSessionCount ?? 'Unknown'}</span>
              <span role="cell">{user.subscriptionTier || 'Unknown'}</span>
              <span role="cell"><LythButton variant="ghost" type="button" aria-label={`Review account ${user.displayName || user.handle || 'account'} (${user.id})`} onClick={() => selectUser(user)}>Review</LythButton></span>
            </div>)}
          </div>
        ) : null}
        {nextCursor && !loading ? <LythButton variant="secondary" type="button" aria-label="Load more registered accounts" aria-disabled={loadingMore} onClick={(event) => {
          if (loadingMore) return;
          paginationFocusPending.current = document.activeElement === event.currentTarget;
          loadUsers({ cursor: nextCursor, append: true });
        }}>{loadingMore ? 'Loading...' : 'Load more'}</LythButton> : null}
      </LythCard>

      {import.meta.env.VITE_INVITATIONS_ONLY === 'true'
        ? <LythCard variant="panel"><a href="/waitlist">Choose people to invite from the waitlist</a></LythCard>
        : <>
      <LythCard variant="panel">
        <div className="panel-header"><h2>Invite account</h2></div>
        <p className="muted">The recipient creates their own password after verifying the invitation.</p>
        <form className="form-grid" onSubmit={submitInvite}>
          <label className="field"><span className="field-label">Email</span><LythInput type="email" required value={invite.email} onChange={(event) => setInvite({ ...invite, email: event.target.value })} /></label>
          <label className="field"><span className="field-label">Display name</span><LythInput value={invite.displayName} onChange={(event) => setInvite({ ...invite, displayName: event.target.value })} /></label>
          <label className="field"><span className="field-label">Handle</span><LythInput value={invite.handle} onChange={(event) => setInvite({ ...invite, handle: event.target.value })} /></label>
          <label className="field"><span className="field-label">Reason code</span><LythInput required value={invite.reasonCode} onChange={(event) => setInvite({ ...invite, reasonCode: event.target.value })} placeholder="OWNER_INVITATION" /></label>
          <label className="field"><span className="field-label">Type INVITE ACCOUNT</span><LythInput required value={invite.confirmation} onChange={(event) => setInvite({ ...invite, confirmation: event.target.value })} /></label>
          <div className="panel-actions"><LythButton type="submit" disabled={actionBusy}>Invite</LythButton></div>
        </form>
        {inviteMessage ? <div className="notice" role="status">{inviteMessage}</div> : null}
      </LythCard>
        </>}

      <LythCard variant="panel">
        <div className="panel-header"><h2>Keeper actions</h2></div>
        <div className="notice capability-unavailable" role="note">Profile editing is unavailable in this admin view. The canonical admin role does not have the social-profile write permission required to edit app profiles.</div>
        {!selected ? <div className="empty-state">Review an account to see controlled actions.</div> : (
          <>
            <div className="detail-list">
              <div><span className="detail-label">Account ID</span><span className="user-account-id">{selected.id}</span></div>
              <div><span className="detail-label">Status</span><span className={`status-pill ${String(detail?.status || 'unknown').toLowerCase()}`}>{detail?.status || 'Unknown'}</span></div>
              <div><span className="detail-label">Plan</span><span>{detail?.subscriptionTier || 'Unknown'}</span></div>
              <div><span className="detail-label">Last sign-in or account creation</span><span>{detail ? formatDateTime(detail.lastLoginAt || detail.createdAt) : 'Unknown'}</span></div>
              <div><span className="detail-label">Active sessions</span><span>{detail?.currentSessionCount ?? 'Unknown'}</span></div>
              <div><span className="detail-label">Contact lookup</span><span>Owner-only in Account support</span></div>
            </div>
            {detailLoading ? <div className="notice" role="status">Loading account details...</div> : null}
            {detailError ? <div className="notice error" role="alert">{detailError} <LythButton variant="secondary" type="button" onClick={() => selectUser(selected)} disabled={actionBusy}>Retry account details</LythButton></div> : null}
            {actionMessage ? <div className="notice" role="status">{actionMessage}</div> : null}
            {!action ? <div className="panel-actions">
              <LythButton variant="danger" type="button" onClick={() => beginAction('suspend')} disabled={!detail || detailLoading || actionBusy}>Suspend</LythButton>
              <LythButton variant="secondary" type="button" onClick={() => beginAction('reactivate')} disabled={!detail || detailLoading || actionBusy}>Reactivate</LythButton>
              <LythButton variant="danger" type="button" onClick={() => beginAction('lock')} disabled={!detail || detailLoading || actionBusy}>Lock</LythButton>
              {import.meta.env.VITE_INVITATIONS_ONLY !== 'true' && <LythButton variant="ghost" type="button" onClick={() => beginAction('resend')} disabled={!detail || detailLoading || actionBusy}>Resend verification</LythButton>}
              <LythButton variant="ghost" type="button" onClick={() => beginAction('revoke')} disabled={!detail || detailLoading || actionBusy}>Revoke sessions</LythButton>
              <LythButton variant="danger" type="button" onClick={() => beginAction('delete')} disabled={!detail || detailLoading || actionBusy}>Delete</LythButton>
            </div> : (
              <div className="form-grid">
                <label className="field"><span className="field-label">Reason code</span><LythInput value={reasonCode} onChange={(event) => setReasonCode(event.target.value)} placeholder="SECURITY_REMEDIATION" /></label>
                <label className="field"><span className="field-label">Type {action === 'delete' ? `DELETE ${selected.id}` : action === 'suspend' ? 'SUSPEND ACCOUNT' : action === 'reactivate' ? 'REACTIVATE ACCOUNT' : action === 'lock' ? 'LOCK ACCOUNT' : action === 'resend' ? 'RESEND VERIFICATION' : 'REVOKE SESSIONS'}</span><LythInput value={confirmation} onChange={(event) => setConfirmation(event.target.value)} /></label>
                <div className="panel-actions"><LythButton variant="danger" type="button" onClick={runAction} disabled={actionBusy}>Confirm action</LythButton><LythButton variant="ghost" type="button" onClick={() => setAction(null)} disabled={actionBusy}>Cancel</LythButton></div>
              </div>
            )}
          </>
        )}
      </LythCard>
    </PageLayout>
  );
}

function idempotencyKey() {
  return globalThis.crypto?.randomUUID?.() || `keeper-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export default Users;
