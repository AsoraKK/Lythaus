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
  expect(await screen.findByText('fixture')).toBeInTheDocument();
  expect(screen.queryByText('Decide')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Refresh'}));
  expect(await screen.findByText('No moderation cases found.')).toBeInTheDocument();
  expect(adminRequest.mock.calls).toEqual([['moderation/cases'],['moderation/cases']]);
});

it('never reports an empty list when a response is invalid', async () => {
  adminRequest.mockResolvedValue({});
  render(<Flags readOnly />);
  expect(await screen.findByText('The case list could not be verified.')).toBeInTheDocument();
  expect(screen.queryByText('No moderation cases found.')).not.toBeInTheDocument();
});
