import { useState } from 'react';
import { adminRequest } from '../api/adminApi.js';

export default function Companies() {
  const [items, setItems] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  async function refresh(company, status) {
    if (busy) return;
    if (
      company &&
      !window.confirm(
        'Confirm the ' +
          status +
          ' decision for ' +
          company.name +
          ' at ' +
          company.domain +
          ' after reviewing its representative and domain evidence?',
      )
    )
      return;
    setBusy(true);
    setError(false);
    try {
      if (company)
        await adminRequest('companies', {
          method: 'POST',
          body: {
            representative: company.representative,
            domain: company.domain,
            status,
            confirmed: true,
          },
        });
      const queue = await adminRequest('companies');
      setItems(queue.items);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="page">
      <h1>Company verification</h1>
      <p>
        Verify the registered organisation, control of its domain and the representative’s authority before
        approval. Promotions require a separate confirmed Level 5 assessment.
      </p>
      <button disabled={busy} onClick={() => refresh()}>
        Load reviews
      </button>
      {error && <p role="alert">Couldn’t complete the request. Reload the queue to check the current status.</p>}
      {items?.length === 0 && <p>No companies to review.</p>}
      {items?.map((row) => (
        <article key={row.representative}>
          <h2>{row.name}</h2>
          <p>
            {row.domain} · {row.status}
          </p>
          <p>Representative {row.representative}</p>
          {row.status === 'pending' ? (
            <>
              <button disabled={busy} onClick={() => refresh(row, 'verified')}>
                Verify company
              </button>
              <button disabled={busy} onClick={() => refresh(row, 'declined')}>
                Decline
              </button>
            </>
          ) : (
            <button disabled={busy} onClick={() => refresh(row, 'suspended')}>
              Suspend company
            </button>
          )}
        </article>
      ))}
    </section>
  );
}
