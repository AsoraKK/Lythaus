import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Waitlist from './Waitlist.jsx';
import { adminRequest } from '../api/adminApi.js';

vi.mock('../api/adminApi.js', () => ({ adminRequest: vi.fn() }));

const waitlistId = '01900000-0000-7000-8000-000000000001';

const firstPage = {
  items: [{
    id: waitlistId,
    email: 'person@example.com',
    status: 'waiting',
    source: 'lythaus.co',
    createdAt: '2026-08-14T07:00:00.000Z',
    retentionHold: false,
    inviteDeliveryState: 'not_invited',
  }],
  nextCursor: 'next-page',
  inviteFeatureEnabled: true,
  summary: { totalWaiting: 123, last7Days: 18 }
};

function ownerDenied() {
  return Promise.reject(Object.assign(new Error('Denied'), { status: 403 }));
}

function emptyPage() {
  return { items: [], nextCursor: null, summary: { totalWaiting: 0, last7Days: 0, last24Hours: 0 } };
}

describe('Waitlist', () => {
  beforeEach(() => {
    adminRequest.mockReset();
    adminRequest.mockImplementation((path) => path === 'account-support/access' ? ownerDenied() : Promise.resolve(emptyPage()));
  });

  it('shows loading before rendering any PII, then renders summary and table', async () => {
    let resolveRequest;
    adminRequest.mockImplementation((path) => path === 'account-support/access' ? ownerDenied() : new Promise((resolve) => { resolveRequest = resolve; }));
    render(<Waitlist />);
    expect(screen.getByText('Loading waitlist...')).toBeInTheDocument();
    expect(screen.queryByText('person@example.com')).not.toBeInTheDocument();

    resolveRequest(firstPage);
    await waitFor(() => expect(screen.getByText('person@example.com')).toBeInTheDocument());
    expect(screen.getByText('123')).toBeInTheDocument();
    expect(screen.getByText('18')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Email' })).toBeInTheDocument();
    expect(screen.queryByText('01900000-0000-7000-8000-000000000001')).not.toBeInTheDocument();
  });

  it('renders the exact empty state', async () => {
    adminRequest.mockResolvedValue({ items: [], nextCursor: null, summary: { totalWaiting: 0, last7Days: 0 } });
    render(<Waitlist />);
    expect(await screen.findByText('No waitlist signups yet')).toBeInTheDocument();
    expect(screen.getByText('New waitlist requests will appear here.')).toBeInTheDocument();
  });

  it('renders a safe API error state', async () => {
    adminRequest.mockImplementation((path) => path === 'account-support/access' ? ownerDenied() : Promise.resolve({ error: 'database stack detail' }));
    render(<Waitlist />);
    expect(await screen.findByText('Waitlist data could not be loaded.')).toBeInTheDocument();
    expect(screen.queryByText('database stack detail')).not.toBeInTheDocument();
  });

  it('keeps waitlist viewing available while invitation sending is disabled', async () => {
    adminRequest.mockImplementation((path) => path === 'account-support/access' ? ownerDenied() : Promise.resolve({ ...firstPage, inviteFeatureEnabled: false }));
    render(<Waitlist />);
    expect(await screen.findByText('person@example.com')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Invite sending is disabled');
    expect(screen.getByText('Invites disabled')).toBeInTheDocument();
    expect(screen.queryByLabelText('Update waitlist status for person@example.com')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send invite' })).not.toBeInTheDocument();
  });

  it('updates status without sending email on the pre-invitation schema', async () => {
    adminRequest.mockImplementation((path) => {
      if (path === 'account-support/access') return ownerDenied();
      if (path === 'waitlist') return Promise.resolve({ ...firstPage, inviteFeatureEnabled: false, manualStatusEnabled: true });
      if (path.endsWith('/status')) return Promise.resolve({ id: firstPage.items[0].id, status: 'invited' });
      if (path.endsWith('/retention-hold')) return Promise.resolve({ id: firstPage.items[0].id, retentionHold: true });
      return Promise.reject(new Error('Unexpected test route'));
    });
    render(<Waitlist />);
    await screen.findByText('person@example.com');
    fireEvent.change(screen.getByLabelText('Update waitlist status for person@example.com'), { target: { value: 'invited' } });
    expect(screen.getByRole('note')).toHaveTextContent('person@example.com');
    expect(screen.getByText('Record the status change from waiting to invited without sending email.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Waitlist reason code'), { target: { value: 'BETA_INVITE' } });
    fireEvent.change(screen.getByLabelText('Waitlist confirmation'), { target: { value: `UPDATE WAITLIST STATUS ${waitlistId} TO INVITED` } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(screen.getByText('invited', { selector: 'span.waitlist-status' })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Place hold' }));
    expect(screen.getByText('Place the retention hold for this contact.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Waitlist reason code'), { target: { value: 'RETENTION_REVIEW' } });
    fireEvent.change(screen.getByLabelText('Waitlist confirmation'), { target: { value: `PLACE RETENTION HOLD ${waitlistId}` } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Release hold' })).toBeInTheDocument());
    expect(adminRequest.mock.calls.some(([path]) => path.endsWith('/invite'))).toBe(false);
    expect(adminRequest).toHaveBeenCalledWith(`waitlist/${firstPage.items[0].id}/status`, {
      method: 'POST', body: { status: 'invited', reasonCode: 'BETA_INVITE', confirmation: `UPDATE WAITLIST STATUS ${waitlistId} TO INVITED` }
    });
    expect(adminRequest).toHaveBeenCalledWith(`waitlist/${firstPage.items[0].id}/retention-hold`, {
      method: 'POST', body: { active: true, reasonCode: 'RETENTION_REVIEW', confirmation: `PLACE RETENTION HOLD ${waitlistId}` }
    });
  });

  it('shows a revoked invite state without offering a duplicate send action', async () => {
    adminRequest.mockImplementation((path) => path === 'account-support/access' ? ownerDenied() : Promise.resolve({
      ...firstPage,
      items: [{ ...firstPage.items[0], inviteDeliveryState: 'revoked' }],
    }));
    render(<Waitlist />);
    expect(await screen.findByText('person@example.com')).toBeInTheDocument();
    expect(screen.getByText('Invite revoked')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send invite' })).not.toBeInTheDocument();
  });

  it('offers a confirmed reissue for an expired invite and explains that the old code stops working', async () => {
    adminRequest.mockImplementation((path) => path === 'account-support/access' ? ownerDenied() : Promise.resolve({
      ...firstPage,
      items: [{ ...firstPage.items[0], status: 'invited', inviteDeliveryState: 'expired' }],
    }));
    render(<Waitlist />);
    await screen.findByText('person@example.com');
    fireEvent.click(screen.getByRole('button', { name: 'Reissue invite' }));
    expect(screen.getByRole('note')).toHaveTextContent('This replacement invalidates the previous code.');
    expect(screen.getByLabelText('Waitlist confirmation')).toHaveAttribute('placeholder', `SEND WAITLIST INVITE ${waitlistId}`);
  });

  it('does not offer a first send for a legacy invited row without invite delivery history', async () => {
    adminRequest.mockImplementation((path) => path === 'account-support/access' ? ownerDenied() : Promise.resolve({
      ...firstPage,
      items: [{ ...firstPage.items[0], status: 'invited', inviteDeliveryState: 'not_invited' }],
    }));
    render(<Waitlist />);
    await screen.findByText('person@example.com');
    expect(screen.queryByRole('button', { name: 'Send invite' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reissue invite' })).not.toBeInTheDocument();
  });

  it('offers the first invite only for a waiting row without invite history', async () => {
    adminRequest.mockImplementation((path) => path === 'account-support/access' ? ownerDenied() : Promise.resolve(firstPage));
    render(<Waitlist />);
    await screen.findByText('person@example.com');
    expect(screen.getByRole('button', { name: 'Send invite' })).toBeInTheDocument();
  });

  it('does not offer reissue when a failed send has uncertain or permanent provider outcome', async () => {
    adminRequest.mockImplementation((path) => path === 'account-support/access' ? ownerDenied() : Promise.resolve({
      ...firstPage,
      items: [{ ...firstPage.items[0], inviteDeliveryState: 'delivery_attention' }],
    }));
    render(<Waitlist />);
    await screen.findByText('person@example.com');
    expect(screen.getByText('Delivery needs review')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reissue invite' })).not.toBeInTheDocument();
  });

  it('does not offer reissue for bounced, rejected, or complained addresses', async () => {
    for (const inviteDeliveryState of ['bounced', 'rejected', 'complained']) {
      adminRequest.mockImplementation((path) => path === 'account-support/access' ? ownerDenied() : Promise.resolve({
        ...firstPage,
        items: [{ ...firstPage.items[0], status: 'invited', inviteDeliveryState }],
      }));
      const view = render(<Waitlist />);
      await screen.findByText('person@example.com');
      expect(screen.queryByRole('button', { name: 'Reissue invite' })).not.toBeInTheDocument();
      view.unmount();
    }
  });

  it('offers a retry after a list error and loads the authorized list', async () => {
    let requests = 0;
    adminRequest.mockImplementation((path) => {
      if (path === 'account-support/access') return ownerDenied();
      requests += 1;
      return requests === 1 ? Promise.reject(new Error('temporary failure')) : Promise.resolve(firstPage);
    });

    render(<Waitlist />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Waitlist data could not be loaded.');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('person@example.com')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('uses the opaque next cursor and appends the next page', async () => {
    let page = 0;
    adminRequest.mockImplementation((path) => {
      if (path === 'account-support/access') return ownerDenied();
      if (path !== 'waitlist') return Promise.reject(new Error('Unexpected test route'));
      page += 1;
      return Promise.resolve(page === 1 ? firstPage : {
        items: [{ id: 'second', email: 'second@example.com', status: 'waiting', source: 'lythaus.co', createdAt: '2026-08-13T07:00:00.000Z', retentionHold: false }],
        nextCursor: null,
        summary: firstPage.summary
      });
    });
    render(<Waitlist />);
    await screen.findByText('person@example.com');
    fireEvent.click(screen.getByRole('button', { name: 'Load more waitlist contacts' }));
    await screen.findByText('second@example.com');
    expect(adminRequest).toHaveBeenLastCalledWith('waitlist', { query: { q: '', status: '', source: '', createdAfter: '', createdBefore: '', limit: 50, cursor: 'next-page' } });
  });

  it('ignores an in-flight older page after a newer waitlist search completes', async () => {
    const searchResult = { ...firstPage.items[0], id: 'search-result', email: 'search@example.invalid' };
    const staleResult = { ...firstPage.items[0], id: 'stale-result', email: 'stale@example.invalid' };
    let resolveNextPage;
    let resolveSearch;
    adminRequest.mockImplementation((path, options) => {
      if (path === 'account-support/access') return ownerDenied();
      if (path !== 'waitlist') return Promise.reject(new Error('Unexpected test route'));
      if (options.query.cursor === 'next-page') return new Promise((resolve) => { resolveNextPage = resolve; });
      if (options.query.q === 'search@example.invalid') return new Promise((resolve) => { resolveSearch = resolve; });
      return Promise.resolve(firstPage);
    });

    render(<Waitlist />);
    await screen.findByText('person@example.com');
    fireEvent.click(screen.getByRole('button', { name: 'Load more waitlist contacts' }));
    fireEvent.change(screen.getByLabelText('Search waitlist by exact email'), { target: { value: 'search@example.invalid' } });
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }));

    await act(async () => { resolveSearch({ items: [searchResult], nextCursor: 'search-next', summary: firstPage.summary }); });
    expect(await screen.findByText('search@example.invalid')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Load more waitlist contacts' })).toBeEnabled();

    await act(async () => { resolveNextPage({ items: [staleResult], nextCursor: null, summary: firstPage.summary }); });
    expect(screen.queryByText('stale@example.invalid')).not.toBeInTheDocument();
    expect(screen.getByText('search@example.invalid')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Load more waitlist contacts' })).toBeEnabled();
  });

  it('submits the labelled exact-email search from the keyboard', async () => {
    const keyboard = userEvent.setup();
    const result = { ...firstPage.items[0], email: 'keyboard@example.invalid' };
    adminRequest.mockImplementation((path, options) => {
      if (path === 'account-support/access') return ownerDenied();
      if (path !== 'waitlist') return Promise.reject(new Error('Unexpected test route'));
      return Promise.resolve(options.query.q ? { ...firstPage, items: [result], nextCursor: null } : emptyPage());
    });

    render(<Waitlist />);
    await screen.findByText('No waitlist signups yet');
    const search = screen.getByRole('textbox', { name: 'Search waitlist by exact email' });
    await act(async () => {
      await keyboard.type(search, 'keyboard@example.invalid');
      await keyboard.keyboard('{Enter}');
    });

    expect(await screen.findByText('keyboard@example.invalid')).toBeInTheDocument();
    expect(adminRequest).toHaveBeenLastCalledWith('waitlist', { query: { q: 'keyboard@example.invalid', status: '', source: '', createdAfter: '', createdBefore: '', limit: 50, cursor: null } });
  });

  it('announces page loading and keeps keyboard focus through pagination', async () => {
    const keyboard = userEvent.setup();
    const second = { ...firstPage.items[0], id: 'second-page', email: 'second@example.invalid' };
    let resolveNextPage;
    adminRequest.mockImplementation((path, options) => {
      if (path === 'account-support/access') return ownerDenied();
      if (path !== 'waitlist') return Promise.reject(new Error('Unexpected test route'));
      if (options.query.cursor === 'next-page') return new Promise((resolve) => { resolveNextPage = resolve; });
      return Promise.resolve(firstPage);
    });

    render(<Waitlist />);
    await screen.findByText('person@example.com');
    const loadMore = screen.getByRole('button', { name: 'Load more waitlist contacts' });
    loadMore.focus();
    await act(async () => { await keyboard.keyboard('{Enter}'); });

    expect(loadMore).toHaveAttribute('aria-disabled', 'true');
    expect(loadMore).toBeEnabled();
    expect(document.activeElement).toBe(loadMore);
    expect(screen.getByRole('status')).toHaveTextContent('Loading more waitlist contacts...');
    expect(screen.getByRole('table', { name: 'Waitlist contacts' })).toHaveAttribute('aria-busy', 'true');

    await act(async () => { resolveNextPage({ items: [second], nextCursor: null, summary: firstPage.summary }); });
    expect(await screen.findByText('second@example.invalid')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load more waitlist contacts' })).not.toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByRole('table', { name: 'Waitlist contacts' }));
  });

  it('sends an email-bound invite and changes waitlist state only from delivery evidence', async () => {
    adminRequest.mockImplementation((path) => {
      if (path === 'account-support/access') return ownerDenied();
      if (path === 'waitlist') return Promise.resolve(firstPage);
      if (path.endsWith('/invite')) return Promise.resolve({ id: firstPage.items[0].id, deliveryState: 'queued' });
      if (path.endsWith('/retention-hold')) return Promise.resolve({ id: firstPage.items[0].id, retentionHold: true });
      return Promise.reject(new Error('Unexpected test route'));
    });
    render(<Waitlist />);
    await screen.findByText('person@example.com');
    fireEvent.click(screen.getByRole('button', { name: 'Send invite' }));
    expect(screen.getByRole('note')).toHaveTextContent('person@example.com');
    expect(screen.getByText(/email-bound Lythaus signup code/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Waitlist reason code'), { target: { value: 'BETA_INVITE' } });
    fireEvent.change(screen.getByLabelText('Waitlist confirmation'), { target: { value: `SEND WAITLIST INVITE ${waitlistId}` } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(screen.getByLabelText('Invite delivery: queued')).toBeInTheDocument());
    expect(screen.getByText('waiting', { selector: 'span.waitlist-status' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Place hold' }));
    expect(screen.getByText('Place the retention hold for this contact.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Waitlist reason code'), { target: { value: 'RETENTION_REVIEW' } });
    fireEvent.change(screen.getByLabelText('Waitlist confirmation'), { target: { value: `PLACE RETENTION HOLD ${waitlistId}` } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Release hold' })).toBeInTheDocument());
    expect(adminRequest).toHaveBeenCalledWith(`waitlist/${firstPage.items[0].id}/invite`, expect.objectContaining({
      method: 'POST', body: { reasonCode: 'BETA_INVITE', confirmation: `SEND WAITLIST INVITE ${waitlistId}` },
      headers: { 'Idempotency-Key': expect.any(String) },
    }));
    expect(adminRequest).toHaveBeenCalledWith(`waitlist/${firstPage.items[0].id}/retention-hold`, {
      method: 'POST', body: { active: true, reasonCode: 'RETENTION_REVIEW', confirmation: `PLACE RETENTION HOLD ${waitlistId}` }
    });
  });

  it('cancels a pending action as soon as a filter changes', async () => {
    adminRequest.mockImplementation((path) => path === 'account-support/access' ? ownerDenied() : Promise.resolve(firstPage));
    render(<Waitlist />);
    await screen.findByText('person@example.com');

    fireEvent.click(screen.getByRole('button', { name: 'Send invite' }));
    expect(screen.getByRole('heading', { name: 'Confirm waitlist action' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Search waitlist by exact email'), { target: { value: 'other@example.com' } });

    expect(screen.queryByRole('heading', { name: 'Confirm waitlist action' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirm' })).not.toBeInTheDocument();
  });

  it('cancels a pending action on refresh and clears the contact if access is denied', async () => {
    let waitlistRequests = 0;
    let rejectRefresh;
    adminRequest.mockImplementation((path) => {
      if (path === 'account-support/access') return ownerDenied();
      waitlistRequests += 1;
      if (waitlistRequests === 1) return Promise.resolve(firstPage);
      return new Promise((_resolve, reject) => { rejectRefresh = reject; });
    });
    render(<Waitlist />);
    await screen.findByText('person@example.com');

    fireEvent.click(screen.getByRole('button', { name: 'Send invite' }));
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(screen.queryByRole('heading', { name: 'Confirm waitlist action' })).not.toBeInTheDocument();

    await act(async () => {
      rejectRefresh(Object.assign(new Error('Denied'), { status: 403 }));
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('Administrator access is required');
    expect(screen.queryByText('person@example.com')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirm' })).not.toBeInTheDocument();
  });

  it('clears a pending action and contact data when a mutation is denied', async () => {
    adminRequest.mockImplementation((path) => {
      if (path === 'account-support/access') return ownerDenied();
      if (path === 'waitlist') return Promise.resolve(firstPage);
      if (path.endsWith('/invite')) return Promise.reject(Object.assign(new Error('Denied'), { status: 403 }));
      return Promise.reject(new Error('Unexpected test route'));
    });
    render(<Waitlist />);
    await screen.findByText('person@example.com');

    fireEvent.click(screen.getByRole('button', { name: 'Send invite' }));
    fireEvent.change(screen.getByLabelText('Waitlist reason code'), { target: { value: 'BETA_INVITE' } });
    fireEvent.change(screen.getByLabelText('Waitlist confirmation'), { target: { value: `SEND WAITLIST INVITE ${waitlistId}` } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Administrator access is required');
    expect(screen.queryByText('person@example.com')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Confirm waitlist action' })).not.toBeInTheDocument();
  });

  it('searches an exact email through the bounded Worker filter', async () => {
    let call = 0;
    adminRequest.mockImplementation((path) => {
      if (path === 'account-support/access') return ownerDenied();
      if (path !== 'waitlist') return Promise.reject(new Error('Unexpected test route'));
      call += 1;
      return Promise.resolve(call === 1 ? emptyPage() : firstPage);
    });
    render(<Waitlist />);
    await screen.findByText('No waitlist signups yet');
    fireEvent.change(screen.getByLabelText('Search waitlist by exact email'), { target: { value: 'person@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    await screen.findByText('person@example.com');
    expect(adminRequest).toHaveBeenLastCalledWith('waitlist', { query: { q: 'person@example.com', status: '', source: '', createdAfter: '', createdBefore: '', limit: 50, cursor: null } });
  });

  it('checks an existing account only through owner support and keeps the result read-only', async () => {
    adminRequest.mockImplementation((path) => {
      if (path === 'account-support/access') return Promise.resolve({ available: true });
      if (path === 'waitlist') return Promise.resolve(firstPage);
      if (path === 'account-support/lookup') return Promise.resolve({ state: 'found', account: { id: 'account-id', status: 'active' } });
      return Promise.reject(new Error('Unexpected test route'));
    });
    render(<Waitlist />);
    await screen.findByText('person@example.com');
    fireEvent.click(screen.getByRole('button', { name: 'Check existing account for person@example.com' }));
    expect(await screen.findByText('Existing account · active')).toBeInTheDocument();
    expect(adminRequest).toHaveBeenCalledWith('account-support/lookup', { method: 'POST', body: { email: 'person@example.com', reasonCode: 'SUPPORT_REQUEST' } });
    expect(screen.getAllByText(/never merge identities/i).length).toBeGreaterThan(0);
  });

  it('distinguishes an admin access denial from an empty waitlist', async () => {
    adminRequest.mockImplementation((path) => path === 'account-support/access' ? ownerDenied() : Promise.reject(Object.assign(new Error('Denied'), { status: 403 })));
    render(<Waitlist />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Administrator access is required');
    expect(screen.queryByText('No waitlist signups yet')).not.toBeInTheDocument();
    expect(screen.queryByText('person@example.com')).not.toBeInTheDocument();
  });

  it('explains how to narrow an exact search that reaches the scan limit', async () => {
    let requests = 0;
    adminRequest.mockImplementation((path) => {
      if (path === 'account-support/access') return ownerDenied();
      requests += 1;
      return requests === 1 ? Promise.resolve(emptyPage()) : Promise.reject(Object.assign(new Error('limit'), { status: 422, payload: { error: 'waitlist_search_limit_exceeded' } }));
    });
    render(<Waitlist />);
    await screen.findByText('No waitlist signups yet');
    fireEvent.change(screen.getByLabelText('Search waitlist by exact email'), { target: { value: 'missing@example.invalid' } });
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This exact-email search reached the 1,000-contact scan limit. Narrow the status, source, or date filters and try again.');
  });

  it('describes the delete route as a retention-aware unsubscribe request', async () => {
    adminRequest.mockImplementation((path) => {
      if (path === 'account-support/access') return ownerDenied();
      if (path === 'waitlist') return Promise.resolve(firstPage);
      if (path === `waitlist/${waitlistId}`) return Promise.resolve({ purgeBlockedByRetentionHold: true });
      return Promise.reject(new Error('Unexpected test route'));
    });
    render(<Waitlist />);
    await screen.findByText('person@example.com');
    expect(screen.queryByRole('option', { name: 'Unsubscribe and request purge' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Unsubscribe + request purge' }));
    expect(screen.getByRole('note')).toHaveTextContent('person@example.com');
    expect(screen.getByText(/Current status: waiting; resulting status: unsubscribed\. An active retention hold blocks purge; this action does not immediately delete the contact\./)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Waitlist reason code'), { target: { value: 'RETENTION_REVIEW' } });
    fireEvent.change(screen.getByLabelText('Waitlist confirmation'), { target: { value: `UNSUBSCRIBE AND REQUEST PURGE ${waitlistId}` } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Purge is blocked by the active retention hold');
    expect(adminRequest).toHaveBeenCalledWith(`waitlist/${waitlistId}`, expect.objectContaining({ method: 'DELETE', body: expect.objectContaining({ confirmation: `UNSUBSCRIBE AND REQUEST PURGE ${waitlistId}` }) }));
  });
});
