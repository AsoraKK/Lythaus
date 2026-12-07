// Classify one provider result for one dedicated synthetic-only pool. Caller
// supplies the exact activity interval used for both filtered provider queries.
export function poolObservation({ response, attemptedAt, through, receivedAt, colo, configId, expectedId }) {
  const times = [attemptedAt, through, receivedAt].map(Date.parse);
  if (!expectedId || configId !== expectedId || !colo || !times.every(Number.isFinite)
      || times[1] < times[0] || times[1] - times[0] > 5000 || times[2] < times[1]
      || times[2] - times[0] > 5000 || response?.errors?.length) return 'UNKNOWN';
  const accounts = response?.data?.viewer?.accounts;
  if (accounts?.length !== 1) return 'UNKNOWN';
  const { pool, activity } = accounts[0];
  if (!Array.isArray(pool) || !Array.isArray(activity) || pool.length >= 10000 || activity.length >= 10000) return 'UNKNOWN';
  const inScope = ({ dimensions }) => {
    const minute = Date.parse(dimensions?.datetimeMinute);
    return dimensions?.configId === expectedId && typeof dimensions?.coloCode === 'string'
      && dimensions.coloCode.length > 0 && Number.isFinite(minute)
      && minute <= times[1] && minute + 60000 > times[0];
  };
  if (!pool.every(inScope) || !activity.every(inScope)) return 'UNKNOWN';
  const maxima = pool.map(row => row.max?.waitingClients);
  if (maxima.some(n => Number.isInteger(n) && n > 0)) return 'WAIT_OBSERVED';
  if (!maxima.length || !maxima.every(n => n === 0) || !pool.some(row => row.dimensions?.coloCode === colo)) return 'UNKNOWN';
  if (!activity.length || !activity.every(row => Number.isInteger(row.count) && row.count > 0 &&
      pool.some(observed => observed.dimensions.coloCode === row.dimensions.coloCode
        && observed.dimensions.datetimeMinute === row.dimensions.datetimeMinute))) return 'UNKNOWN';
  return activity.some(row => row.dimensions.coloCode === colo) ? 'ZERO_IN_RETURNED_OBSERVATIONS' : 'UNKNOWN';
}
