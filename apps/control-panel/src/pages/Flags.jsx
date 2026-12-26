import { useCallback, useEffect, useState } from 'react';
import { adminRequest } from '../api/adminApi.js';
import { formatDateTime } from '../utils/formatters.js';
import LythButton from '../components/LythButton.jsx';
import LythCard from '../components/LythCard.jsx';
import LythInput from '../components/LythInput.jsx';
import PageLayout from '../components/PageLayout.jsx';

const MODERATION_GUIDE = {
  title: 'What this page does',
  summary: 'Review reports by case. Each reporter counts once. A complaint or a detector alert alone cannot establish a breach.',
  items: [
    'Check the claim, its evidence and any signs of coordinated reporting. Anger about genuine findings is legitimate.',
    'A flag is evidence, not a public finding.',
    'Allow and block resolve the case; queue keeps it under review.',
    'Every decision requires a stable policy reason code.',
    'AI-generated content cannot be allowed for public publication.'
  ],
  footnote: 'Reopening a case temporarily hides the work. Use no action when reports are unsupported.'
};

const REPORT_CHECKS = {
  compare_claim_with_evidence: 'Check the headline against the reporting and the primary evidence.',
  compare_repeated_opening: 'This opening also appeared in other recent work. Check for a genuine update or repeated teaser.',
  check_reporting_overlap: 'Several reporters also flagged the same other post. Check for coordination and legitimate shared concerns.',
  seek_confidential_provenance: 'Seek private provenance and independent corroboration. A detector score cannot settle this claim.'
};

function ReportChecks({ caseId }) {
  const [report, setReport] = useState(null);
  const [busy, setBusy] = useState(false);
  const inspect = async () => {
    setBusy(true);
    try {
      const data = await adminRequest(`moderation/cases/${encodeURIComponent(caseId)}/report-context`);
      if (data?.purpose !== 'review_only' || !Array.isArray(data.checks)) throw new Error();
      setReport(data);
    } catch {
      setReport({ unavailable: true });
    } finally {
      setBusy(false);
    }
  };
  return <div>
    <LythButton type="button" disabled={busy} onClick={inspect}>Check reporting patterns</LythButton>
    {report?.unavailable && <p role="status">Pattern check unavailable.</p>}
    {report?.checks && <>
      <p>Review prompts based on the last 24 hours. These observations cannot establish wrongdoing.</p>
      {report.limitedSample && <p>Only the most recent reports were sampled.</p>}
      {report.checks.length === 0 && <p>No additional checks suggested.</p>}
      {report.checks.map(check => REPORT_CHECKS[check] && <p key={check}>{REPORT_CHECKS[check]}</p>)}
    </>}
  </div>;
}

function Flags({ readOnly = false }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(readOnly);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);
  const [outcome, setOutcome] = useState('queue');
  const [reasonCode, setReasonCode] = useState('MODERATION.REVIEW_REQUIRED');
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState('');
  const [reviewed, setReviewed] = useState(false);

  const loadCases = useCallback(async () => {
    setReviewed(false);
    setLoading(true);
    setError('');
    try {
      const response = await adminRequest('moderation/cases');
      if (readOnly && !Array.isArray(response?.items)) throw new Error('The case list could not be verified.');
      setItems(response?.items || []);
      setSelected((current) => {
        if (!current) return null;
        return (response?.items || []).find((item) => item.id === current.id) || null;
      });
    } catch (err) {
      setError(err.message || 'Failed to load moderation cases.');
    } finally {
      setLoading(false);
    }
  }, [readOnly]);

  useEffect(() => {
    loadCases();
  }, [loadCases]);

  const submitDecision = async (action) => {
    if (!selected || !reviewed || submitting) return;
    const normalizedReason = reasonCode.trim().toUpperCase();
    if (action !== 'reviewed-reports' && !/^[A-Z0-9_.:-]{2,80}$/.test(normalizedReason)) {
      setMessage('Enter a stable policy reason code.');
      return;
    }
    setSubmitting(true);
    setMessage('');
    try {
      const result = await adminRequest(`moderation/cases/${selected.id}/${action}`, {
        method: 'POST',
        body: action === 'rereview'
          ? { expectedCaseState: 'resolved', expectedRevision: selected.revision, reasonCode: normalizedReason }
          : action === 'reviewed-reports'
            ? { through: selected.reportedThrough, decisionId: selected.revision.decisionId }
            : { outcome, reasonCode: normalizedReason, expectedReviewCycleId: selected.reviewCycleId ?? null }
      });
      setMessage(action === 'rereview' ? 'Case reopened for review.'
        : action === 'reviewed-reports' ? 'Reports reviewed. Visibility is unchanged.'
          : `Decision recorded. ${result?.outcome || outcome}.`);
      await loadCases();
    } catch (err) {
      setMessage(err.message || 'Failed to record moderation decision.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <PageLayout
      title="Moderation cases"
      subtitle={readOnly ? 'Private New-Core check · Read only' : 'Review aggregated flags and record auditable visibility decisions.'}
      guide={readOnly ? {
        title: 'Owner testing',
        summary: 'Only moderation cases are available in this private test. You can refresh the list. Decisions and administrator enrollment are disabled.'
      } : MODERATION_GUIDE}
    >
      <div className="page-grid">
        <LythCard variant="panel">
          <div className="panel-header">
            <h2>Cases</h2>
            <LythButton variant="ghost" type="button" onClick={loadCases} disabled={loading}>
              Refresh
            </LythButton>
          </div>
          {error ? <div className="notice error">{error}</div> : null}
          {readOnly && loading && <div role="status">Loading cases…</div>}
          {readOnly && !loading && !error && items.map((item) => (
            <dl key={item.id} className="owner-case">
              <dt>Case</dt><dd>{item.id}</dd>
              <dt>Content</dt><dd>{item.content_type} {item.content_id}</dd>
              <dt>State</dt><dd>{item.state}</dd>
              <dt>Flags</dt><dd>{item.flag_count}</dd>
              <dt>Policy</dt><dd>{item.policy_version}</dd>
              <dt>Created</dt><dd>{formatDateTime(item.created_at)}</dd>
            </dl>
          ))}
          {!readOnly && <div className="data-table">
            <div className="data-row header">
              <span>Case</span>
              <span>Content</span>
              <span>State</span>
              <span>Flags</span>
              <span>Policy</span>
              <span>Created</span>
              <span>Actions</span>
            </div>
            {items.map((item) => (
              <div key={item.id} className="data-row">
                <span>{item.id}</span>
                <span>
                  <strong>{item.content_type}</strong>
                  <span className="muted">{item.content_id}</span>
                </span>
                <span>{item.state}</span>
                <span>{item.flag_count}</span>
                <span>{item.policy_version}</span>
                <span>{formatDateTime(item.created_at)}</span>
                <span>
                  <LythButton variant="ghost" type="button" disabled={submitting || loading} onClick={() => {
                    setMessage('');
                    setReviewed(false);
                    setReasonCode('');
                    setOutcome('queue');
                    setSelected(item);
                  }}>
                    Review
                  </LythButton>
                </span>
              </div>
            ))}
          </div>}
          {!items.length && !loading && !error ? <div className="empty-state" role="status">No moderation cases found.</div> : null}
        </LythCard>

        {!readOnly && <LythCard variant="panel">
          <div className="panel-header"><h2>Record decision</h2></div>
          {message ? <div className="notice" role="status">{message}</div> : null}
          {!selected ? (
            <div className="empty-state">Select a moderation case.</div>
          ) : (
            <div className="form-grid">
              <div className="detail-list">
                <div><span className="detail-label">Case</span><span>{selected.id}</span></div>
                <div><span className="detail-label">Content</span><span>{selected.content_type} {selected.content_id}</span></div>
                <div><span className="detail-label">Reported concerns</span><span>{selected.reportReasons?.map(reason => reason.replaceAll('_', ' ')).join(', ') || 'None pending'}</span></div>
                {selected.content_type === 'post' && selected.state === 'resolved' && (
                  <a href={`https://app.lythaus.co/post/${encodeURIComponent(selected.content_id)}`} target="_blank" rel="noreferrer">View post if available</a>
                )}
              </div>
              {import.meta.env.VITE_REPORT_CONTEXT_ENABLED === 'true' && selected.content_type === 'post' &&
                <ReportChecks key={selected.id} caseId={selected.id} />}
              {selected.state === 'open' && <label className="field">
                <span className="field-label">Outcome</span>
                <LythInput as="select" value={outcome} onChange={(event) => setOutcome(event.target.value)}>
                  <option value="queue">Keep under review</option>
                  <option value="allow">Allow publication</option>
                  <option value="block">Block publication</option>
                </LythInput>
              </label>}
              <label className="field">
                <span className="field-label">Reason code</span>
                <LythInput value={reasonCode} maxLength={80} onChange={(event) => setReasonCode(event.target.value)} />
              </label>
              <label>
                <input type="checkbox" checked={reviewed} onChange={event => setReviewed(event.target.checked)} />
                I reviewed the evidence and checked for misleading claims, genuine reporting and coordinated abuse.
              </label>
              <div className="panel-actions">
                {selected.state === 'open' && <LythButton type="button" onClick={() => submitDecision('decision')} disabled={submitting || loading || !reviewed}>
                  Record decision
                </LythButton>}
                {selected.state === 'resolved' && selected.revision && selected.reportedThrough && <>
                  <LythButton type="button" onClick={() => submitDecision('reviewed-reports')} disabled={submitting || loading || !reviewed}>No action needed</LythButton>
                  {['post', 'comment'].includes(selected.content_type) &&
                    <LythButton type="button" onClick={() => submitDecision('rereview')} disabled={submitting || loading || !reviewed}>Reopen and temporarily hide</LythButton>}
                </>}
              </div>
            </div>
          )}
        </LythCard>}
      </div>
    </PageLayout>
  );
}

export default Flags;
