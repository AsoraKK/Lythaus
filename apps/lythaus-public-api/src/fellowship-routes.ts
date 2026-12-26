import type { DatabaseClient } from '@lythaus/db';
import { ownFellowStatements } from '../../../packages/db/src/fellowship-compensation.ts';
import { FELLOWSHIP_POLICY, FellowshipRefusal } from '../../../packages/contracts/src/fellowship.ts';
import { readFellowship, readOwnReport, readReport, reviewFellowship, submitFellowship, submitReport } from '../../../packages/db/src/fellowship.ts';

interface FellowshipService {
  policy?: string;
  publicReports?: string;
  statements?: string;
  authenticate(): Promise<{userId:string}>;
  run<T>(work:(db:DatabaseClient)=>Promise<T>):Promise<T>;
  mutate(actor:string, work:()=>Promise<Response>):Promise<Response>;
  read(): Promise<unknown>;
  respond(body:unknown, status:number): Response;
}

export async function handleFellowship(request:Request, api:FellowshipService):Promise<Response> {
  const unavailable = () => api.respond({error:'fellowship_unavailable'},404);
  if (api.policy !== FELLOWSHIP_POLICY) return unavailable();
  const path = new URL(request.url).pathname.slice('/api/fellowship/'.length);
  const report = path.match(/^reports\/([^/]+)$/);
  const ownReport = path.match(/^me\/reports\/([^/]+)$/);
  const review = path.match(/^applications\/([^/]+)\/(review|appeal)$/);
  const correction = path.match(/^reports\/([^/]+)\/corrections$/);
  async function execute(work:(db:DatabaseClient)=>Promise<unknown>, status=200) {
    try {
      return api.respond(await api.run(work),status);
    } catch (err) {
      if (err instanceof FellowshipRefusal) return api.respond({error:err.message}, err.status);
      throw err;
    }
  }
  if (request.method==='GET' && report) {
    if (api.publicReports !== 'true') return unavailable();
    const viewer = request.headers.has('authorization') ? (await api.authenticate()).userId : null;
    return execute(db=>readReport(db,report[1],viewer));
  }
  if (request.method==='GET' && path==='me') {
    const {userId}=await api.authenticate();
    return execute(async db=>({
      ...await readFellowship(db,userId),
      ...(api.statements==='true' ? {statements:await ownFellowStatements(db,userId)} : {}),
    }));
  }
  if (request.method==='GET' && ownReport) {
    const {userId}=await api.authenticate();
    return execute(db=>readOwnReport(db,ownReport[1],userId));
  }
  if (request.method!=='POST' || (!review && !correction && path!=='applications' && path!=='reports')) return unavailable();
  const {userId}=await api.authenticate();
  return api.mutate(userId,async()=>{
    const data = await api.read();
    if (review?.[2]==='review') return execute(db=>reviewFellowship(db,userId,review[1],data));
    if (path==='applications' || review) return execute(db=>submitFellowship(db,userId,data,review?.[1]),201);
    return execute(db=>submitReport(db,userId,data,correction?.[1]),202);
  });
}
