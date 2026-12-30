import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { adminRequest } from '../api/adminApi.js';

vi.mock('../api/adminApi.js', () => ({ adminRequest: vi.fn() }));

const id = '01900000-0000-7000-8000-000000000001';
const email = 'friend@example.test';
const created = { id, status: 'waiting', source: 'owner' };
const saved = { ...created, email, retentionHold: false, inviteDeliveryState: 'not_invited', createdAt: '2026-12-30T11:00:00Z' };
const other = { ...saved, id: '01900000-0000-7000-8000-000000000002', email: 'other@example.test', source: 'lythaus.co' };
const page = (...items) => ({ items, inviteFeatureEnabled: true, summary: { totalWaiting: items.length } });
const button = name => screen.getByRole('button', { name });
const form = () => screen.getByRole('form', { name: 'Add a person to the waitlist' });
let Waitlist;

beforeAll(async () => {
  vi.stubEnv('VITE_INVITATIONS_ONLY', 'true');
  Waitlist = (await import('./Waitlist.jsx')).default;
});
afterAll(() => vi.unstubAllEnvs());

async function start() {
  render(<Waitlist />);
  fireEvent.click(await screen.findByRole('button', { name: 'Add person' }));
  const field = screen.getByLabelText('Email address');
  expect(field).toHaveFocus();
  fireEvent.change(field, { target: { value: email.toUpperCase() } });
  expect(button('Send invite')).toBeDisabled();
}

describe('Owner waitlist', () => {
  beforeEach(() => {
    adminRequest.mockReset().mockResolvedValueOnce(page(other));
  });

  it('saves once, verifies the recipient on refresh and only sends a code on separate confirmation', async () => {
    let resolveAdd;
    adminRequest.mockImplementationOnce(() => new Promise(resolve => { resolveAdd = resolve; }))
      .mockResolvedValueOnce(page(other, saved)).mockResolvedValueOnce({ deliveryState: 'queued' });
    await start();
    const search = screen.getByLabelText('Search waitlist by exact email');
    fireEvent.change(search, { target: { value: other.email } });
    fireEvent.submit(form());
    fireEvent.submit(form());
    expect(button('Adding…')).toBeDisabled();
    expect(adminRequest).toHaveBeenCalledTimes(2);
    expect(adminRequest).toHaveBeenLastCalledWith('waitlist', {
      method: 'POST', body: { email: email.toUpperCase(), reasonCode: 'OWNER_WAITLIST_ADD', confirmation: 'ADD WAITLIST' }
    });
    await act(async () => resolveAdd(created));
    expect(search).toHaveValue('');
    expect(adminRequest).toHaveBeenCalledTimes(3);
    expect(adminRequest.mock.calls[2][1].query.q).toBe('');
    const review = screen.getByRole('group', { name: 'Confirm invitation' });
    expect(review).toHaveFocus();
    expect(within(review).getByText(email)).toBeInTheDocument();
    expect(screen.getByText(/No email has been sent/)).toBeInTheDocument();
    fireEvent.click(within(review).getByText('Send code'));
    expect(await screen.findByText('Invite queued')).toBeInTheDocument();
    expect(adminRequest).toHaveBeenCalledTimes(4);
    expect(adminRequest).toHaveBeenLastCalledWith('waitlist/' + id + '/invite', {
      method: 'POST', body: { reasonCode: 'OWNER_INVITATION', confirmation: 'SEND WAITLIST INVITE ' + id },
      headers: { 'Idempotency-Key': expect.any(String) }
    });
  });

  it('cancels before saving, returning keyboard focus to the add button', async () => {
    await start();
    fireEvent.click(button('Cancel'));
    await waitFor(() => expect(button('Add person')).toHaveFocus());
    expect(screen.queryByLabelText('Email address')).not.toBeInTheDocument();
    expect(adminRequest).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['missing', page(other)],
    ['different address', page({ ...saved, email: other.email })],
    ['different source', page({ ...saved, source: 'lythaus.co' })],
    ['on hold', page({ ...saved, retentionHold: true })],
    ['unsubscribed', page({ ...saved, status: 'unsubscribed' })],
    ['queued', page({ ...saved, inviteDeliveryState: 'queued' })],
    ['disabled', { ...page(saved), inviteFeatureEnabled: false }]
  ])('leaves a %s contact alone after saving', async (_, refreshed) => {
    adminRequest.mockResolvedValueOnce(created).mockResolvedValueOnce(refreshed);
    await start();
    fireEvent.click(button('Add to waitlist'));
    await screen.findByText(/No email has been sent/);
    expect(screen.queryByRole('group', { name: 'Confirm invitation' })).not.toBeInTheDocument();
    expect(adminRequest).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['waitlist_duplicate', /already on the list/],
    ['user_email_exists', /already has an account/],
    ['invalid_email', /one valid email/],
    ['unknown', /couldn’t confirm/]
  ])('keeps the address editable and sends nothing after %s', async (error, message) => {
    adminRequest.mockRejectedValueOnce({ payload: { error } });
    await start();
    fireEvent.submit(form());
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByLabelText('Email address')).toBeEnabled();
    expect(adminRequest).toHaveBeenCalledTimes(2);
  });

  it.each([401, 403])('clears private contact details after losing access (%i)', async status => {
    adminRequest.mockRejectedValueOnce({ status });
    await start();
    fireEvent.change(screen.getByLabelText('Search waitlist by exact email'), { target: { value: other.email } });
    fireEvent.submit(form());
    await screen.findByRole('alert');
    expect(screen.queryByText(other.email)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Search waitlist by exact email')).toHaveValue('');
    expect(screen.queryByLabelText('Email address')).not.toBeInTheDocument();
    expect(screen.queryByText('Add person')).not.toBeInTheDocument();
    expect(adminRequest).toHaveBeenCalledTimes(2);
  });
});
