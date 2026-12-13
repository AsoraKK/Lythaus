export async function readArchiveHead({ARCHIVE,WINDOW_START,WINDOW_END},key,now=Date.now) {
  const start=Date.parse(WINDOW_START), end=Date.parse(WINDOW_END);
  if (!Number.isFinite(start) || !Number.isFinite(end)
    || new Date(start).toISOString()!==WINDOW_START || new Date(end).toISOString()!==WINDOW_END
    || end<=start || end-start>2*60*60*1000) throw new Error('recovery_observer_window');
  const opened=now();
  if (!(start<=opened && opened<end)) throw new Error('recovery_observer_window');
  const entry=await ARCHIVE.head(key);
  const completed=now();
  if (!(opened<=completed && completed<end)) throw new Error('recovery_observer_window');
  return entry;
}
