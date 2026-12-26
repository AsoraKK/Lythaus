import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { adminRequest } from '../api/adminApi.js';
import Companies from './Companies.jsx';

vi.mock('../api/adminApi.js', () => ({ adminRequest: vi.fn() }));
const application = { name: 'Sample', domain: 'sample.test', representative: 'member', status: 'pending' };

beforeEach(() => adminRequest.mockReset());
afterEach(() => vi.restoreAllMocks());

it('only sends a confirmed decision for the displayed domain and refreshes the queue', async () => {
  const user = userEvent.setup();
  const confirmation = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  adminRequest.mockResolvedValueOnce({ items: [application] })
    .mockResolvedValueOnce({ changed: true })
    .mockResolvedValueOnce({ items: [{ ...application, status: 'verified' }] });
  render(<Companies />);
  await user.click(screen.getByText('Load reviews'));
  await user.click(await screen.findByText('Verify company'));
  expect(confirmation).toHaveBeenCalledWith(expect.stringContaining('sample.test'));
  expect(adminRequest).toHaveBeenCalledTimes(1);
  await user.click(screen.getByText('Verify company'));
  expect(adminRequest).toHaveBeenCalledWith('companies', {
    method: 'POST',
    body: { representative: 'member', domain: 'sample.test', status: 'verified', confirmed: true },
  });
  expect(await screen.findByText('Suspend company')).toBeEnabled();
  expect(screen.queryByText('Decline')).not.toBeInTheDocument();
});

it('surfaces a stale review without promising a successful suspension', async () => {
  const user = userEvent.setup();
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  adminRequest.mockResolvedValueOnce({ items: [{ ...application, status: 'verified' }] })
    .mockRejectedValueOnce(new Error('conflict'));
  render(<Companies />);
  await user.click(screen.getByText('Load reviews'));
  await user.click(await screen.findByText('Suspend company'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Reload the queue');
  expect(screen.getByText('Load reviews')).toBeEnabled();
});
