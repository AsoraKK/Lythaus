import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adminRequest } from '../api/adminApi.js';
import CommunityTriage from './CommunityTriage.jsx';
import Flags from './Flags.jsx';

vi.mock('../api/adminApi.js', () => ({ adminRequest: vi.fn() }));

describe('private case triage', () => {
  beforeEach(() => adminRequest.mockReset());
  afterEach(() => vi.unstubAllEnvs());

  it('shows pattern checks only on request and closes unsupported reports without a visibility decision', async () => {
    vi.stubEnv('VITE_REPORT_CONTEXT_ENABLED', 'true');
    const user = userEvent.setup();
    const item = { id:'case', content_type:'post', content_id:'post', state:'resolved',
      revision:{decisionId:'decision'}, flag_count:1, reportedThrough:'now' };
    adminRequest.mockResolvedValueOnce({items:[item]})
      .mockResolvedValueOnce({purpose:'review_only', limitedSample:true, checks:['check_reporting_overlap']})
      .mockResolvedValueOnce({reviewed:true}).mockResolvedValueOnce({items:[]});
    render(<Flags/>);
    await user.click(await screen.findByText('Review'));
    expect(adminRequest).toHaveBeenCalledTimes(1);
    await user.click(screen.getByText('Check reporting patterns'));
    expect(await screen.findByText(/Check for coordination/)).toBeInTheDocument();
    expect(screen.getByText(/most recent reports/)).toBeInTheDocument();
    expect(screen.getByText('No action needed')).toBeDisabled();
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByText('No action needed'));
    expect(adminRequest).toHaveBeenCalledWith('moderation/cases/case/reviewed-reports', {
      method:'POST', body:{through:'now', decisionId:'decision'}
    });
    expect(await screen.findByText(/Visibility is unchanged/)).toBeInTheDocument();
  });

  for (const restricted of [true, false]) {
    it(`routes ${restricted ? 'restricted' : 'standard'} cases without copying private evidence into ballots`, async () => {
      const user = userEvent.setup();
      adminRequest.mockResolvedValueOnce({ items: [{ appealId: 'test-id', state: 'submitted' }] })
        .mockResolvedValueOnce({ appealId: 'test-id', state: 'submitted', evidence: {
          frozen_content: { body:'private witness' }, classifier_evidence: [{ comment:'private signal' }]
        } })
        .mockResolvedValueOnce({ appealId: 'test-id', state: restricted ? 'restricted_review' : 'open' });
      render(<CommunityTriage />);
      await user.click(screen.getByText('Load community queue'));
      await user.click(await screen.findByText('Inspect privately'));
      await screen.findByText('private witness');
      expect(screen.queryByText('private signal')).toBeNull();
      const standard = screen.getByText('Open standard review');
      expect(standard).toBeDisabled();
      await user.type(screen.getByLabelText('Safe excerpt for community review'), 'Redacted');
      await user.type(screen.getByLabelText('Relevant rule and context'), 'Context');
      await user.click(screen.getByRole('checkbox'));
      await user.click(restricted ? screen.getByText('Keep restricted') : standard);
      expect(adminRequest).toHaveBeenLastCalledWith('appeals/test-id/triage', {
        method:'POST', body: restricted ? { reviewClass:'restricted', reasonCode:'restricted_material' }
          : { reviewClass:'standard', reasonCode:'safe_text_review', safePreview:'Redacted', ruleContext:'Context' }
      });
      await waitFor(() => expect(screen.queryByText('private witness')).toBeNull());
    });
  }

  it('requires a deliberate review and uses the returned revision to reopen a reported case', async () => {
    const user = userEvent.setup();
    const revision = { decisionId:'decision', sourceEventId:'source', resolvedAt:'then' };
    const item = { id:'case', content_type:'post', content_id:'post', state:'resolved',
      revision, flag_count:1, reportReasons:['misleading_headline'], reportedThrough:'now' };
    adminRequest.mockResolvedValueOnce({ items:[item] })
      .mockResolvedValueOnce({ state:'open' })
      .mockResolvedValueOnce({ items:[{...item, state:'open', reviewCycleId:'new-cycle'}] })
      .mockResolvedValueOnce({outcome:'queue'}).mockResolvedValueOnce({items:[]});
    render(<Flags/>);
    await user.click(await screen.findByText('Review'));
    const reopen = screen.getByText('Reopen and temporarily hide');
    expect(reopen).toBeDisabled();
    expect(screen.getByText('misleading headline')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Reason code'), 'review');
    await user.click(screen.getByRole('checkbox'));
    await user.click(reopen);
    expect(adminRequest).toHaveBeenCalledWith('moderation/cases/case/rereview', {
      method:'POST', body:{ expectedCaseState:'resolved', expectedRevision:revision, reasonCode:'REVIEW' }
    });
    const decide = await screen.findByRole('button', {name:'Record decision'});
    expect(decide).toBeDisabled();
    await user.click(screen.getByRole('checkbox'));
    await user.click(decide);
    expect(adminRequest).toHaveBeenCalledWith('moderation/cases/case/decision', {
      method:'POST', body:{ outcome:'queue', reasonCode:'REVIEW', expectedReviewCycleId:'new-cycle' }
    });
  });
});
