const states = new Set(['08000','08001','08003','08004','08006','22012','25006','25P02','28000','28P01','40001','40P01','42501','42P01','42703','53100','53200','53300','53400','55P03','57014','57P01','57P02','57P03','XX000']);

export function classify(error: unknown, phase: string) {
  const raw = (error as {code?: unknown})?.code;
  const state = typeof raw === 'string' && states.has(raw) ? raw : 'none';
  const message = error instanceof Error ? error.message : '';
  const category = phase === 'admission' ? 'admission'
    : state === '53200' ? 'memory_pressure'
    : state === '53300' ? 'connection_limit'
    : raw === 'ECONNREFUSED' || state === '08004' ? 'refused'
    : /(?:acquir|pool).*?(?:timed out|timeout)|timeout.*(?:pool|acquir)/i.test(message) ? 'pool_timeout'
    : state === '57014' && !/statement timeout/i.test(message) ? 'canceled'
    : raw === 'ETIMEDOUT' || /timeout|timed out/i.test(message)
      ? phase === 'connect' ? 'connect_timeout' : phase === 'acquire' ? 'begin_timeout' : 'query_timeout'
    : state !== 'none' ? 'postgres'
    : raw === 'ECONNRESET' || /connection terminated/i.test(message) ? 'disconnect'
    : phase === 'connect' ? 'connection' : phase === 'close' ? 'cleanup' : 'unclassified';
  return {phase,category,state};
}
