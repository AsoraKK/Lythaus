import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { adminRequest } from '../api/adminApi.js';
import Flags from './Flags.jsx';

vi.mock('../api/adminApi.js', () => ({ adminRequest: vi.fn() }));
beforeEach(() => { adminRequest.mockReset(); });

it('shows a verified case list with refresh only in the private panel', async () => {
  adminRequest.mockResolvedValueOnce({items:[{id:'fixture',created_at:'2026-12-19T00:00:00Z'}]})
    .mockResolvedValueOnce({items:[]});
  render(<Flags readOnly />);
  expect(screen.getByRole('status')).toHaveTextContent('Loading cases');
  expect(await screen.findByText('fixture')).toBeInTheDocument();
  expect(screen.getByText('Case').tagName).toBe('DT');
  expect(screen.getByText('fixture').tagName).toBe('DD');
  expect(screen.queryByText('Decide')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Refresh'}));
  expect(await screen.findByText('No moderation cases found.')).toBeInTheDocument();
  expect(screen.queryByText('Case')).not.toBeInTheDocument();
  expect(adminRequest.mock.calls).toEqual([['moderation/cases'],['moderation/cases']]);
});

it('removes stale cases after refresh fails and supports a safe retry', async () => {
  adminRequest.mockResolvedValueOnce({items:[{id:'fixture',created_at:'2026-12-19T00:00:00Z'}]})
    .mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValueOnce({items:[]});
  render(<Flags readOnly />);
  await screen.findByText('fixture');
  const refresh = screen.getByRole('button',{name:'Refresh'});
  fireEvent.click(refresh);
  await screen.findByText('Unavailable');
  expect(screen.queryByText('fixture')).not.toBeInTheDocument();
  expect(screen.queryByText('No moderation cases found.')).not.toBeInTheDocument();
  fireEvent.click(refresh);
  await screen.findByText('No moderation cases found.');
  expect(screen.queryByText('Unavailable')).not.toBeInTheDocument();
  expect(screen.getAllByRole('button')).toHaveLength(1);
});

it('never reports an empty list when a response is invalid', async () => {
  adminRequest.mockResolvedValue({});
  render(<Flags readOnly />);
  expect(await screen.findByText('The case list could not be verified.')).toBeInTheDocument();
  expect(screen.queryByText('No moderation cases found.')).not.toBeInTheDocument();
});
