import { useState } from 'react';
import { adminRequest } from '../api/adminApi.js';
import LythButton from '../components/LythButton.jsx';
import LythCard from '../components/LythCard.jsx';
import LythInput from '../components/LythInput.jsx';

export default function CommunityTriage() {
  const [queue, setQueue] = useState(null);
  const [evidence, setEvidence] = useState(null);
  const [preview, setPreview] = useState('');
  const [rule, setRule] = useState('');
  const [reviewed, setReviewed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function request(action) {
    setBusy(true);
    setMessage('');
    try {
      await action();
    } catch {
      setMessage('Unable to confirm the current appeal state. Refresh before continuing.');
      setEvidence(null);
      setQueue(null);
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    setEvidence(null);
    setPreview('');
    setRule('');
    setReviewed(false);
  }

  function refresh() {
    reset();
    return request(async () => {
      const result = await adminRequest('appeals/community/queue');
      if (!Array.isArray(result?.items)) throw new Error();
      setQueue(result.items);
    });
  }

  function inspect(id) {
    reset();
    return request(async () => {
      const item = await adminRequest(`appeals/${encodeURIComponent(id)}/evidence`);
      if (item.appealId !== id || item.state !== 'submitted' ||
          typeof item.evidence?.frozen_content?.body !== 'string') throw new Error();
      setEvidence(item);
    });
  }

  function submit(restricted) {
    if (busy || !evidence || !reviewed) return;
    const id = evidence.appealId;
    // Never copy private evidence or detector results into a reviewer packet.
    const body = restricted
      ? { reviewClass: 'restricted', reasonCode: 'restricted_material' }
      : { reviewClass: 'standard', reasonCode: 'safe_text_review', safePreview: preview.trim(), ruleContext: rule.trim() };
    return request(async () => {
      const saved = await adminRequest(`appeals/${encodeURIComponent(id)}/triage`, { method: 'POST', body });
      if (saved.appealId !== id || saved.state !== (restricted ? 'restricted_review' : 'open')) throw new Error();
      reset();
      setQueue(items => items.filter(item => item.appealId !== id));
      setMessage(restricted ? 'Referred for restricted review.' : 'Timed community review opened.');
    });
  }

  return (
    <LythCard variant="panel">
      <div className="panel-header">
        <h2>Community appeals</h2>
        <LythButton type="button" disabled={busy} onClick={refresh}>Load community queue</LythButton>
      </div>
      <p>Route sensitive material privately. Each eligible reviewer has one equal vote in standard cases.</p>
      {message && <p role="status">{message}</p>}
      {queue?.length === 0 && <p>No cases awaiting triage.</p>}
      {queue?.map(item => (
        <div key={item.appealId} className="panel-actions">
          <span>{item.appealId} · {item.state.replaceAll('_', ' ')}</span>
          {item.state === 'submitted' &&
            <LythButton type="button" disabled={busy} onClick={() => inspect(item.appealId)}>Inspect privately</LythButton>}
        </div>
      ))}
      {evidence && (
        <div className="form-grid">
          <p>Private evidence for {evidence.appealId}</p>
          <blockquote style={{whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}}>{evidence.evidence.frozen_content.body}</blockquote>
          <label className="field">Safe excerpt for community review
            <LythInput as="textarea" maxLength={100000} value={preview} onChange={event => {setPreview(event.target.value); setReviewed(false);}} />
          </label>
          <label className="field">Relevant rule and context
            <LythInput as="textarea" maxLength={4000} value={rule} onChange={event => {setRule(event.target.value); setReviewed(false);}} />
          </label>
          <label><input type="checkbox" checked={reviewed} onChange={event => setReviewed(event.target.checked)} />
            I have checked for conflicts, confidential sources, personal details and restricted material.
          </label>
          <div className="panel-actions">
            <LythButton type="button" onClick={() => submit(true)} disabled={busy || !reviewed}>Keep restricted</LythButton>
            <LythButton type="button" onClick={() => submit(false)} disabled={busy || !reviewed || !preview.trim() || !rule.trim()}>Open standard review</LythButton>
            <LythButton type="button" onClick={reset} disabled={busy}>Close private evidence</LythButton>
          </div>
        </div>
      )}
    </LythCard>
  );
}
