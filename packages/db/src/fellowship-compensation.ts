import type { DatabaseClient } from './index.ts';
import { projectFellowCompensation } from '../../contracts/src/fellowship-compensation.ts';
import { FELLOWSHIP_POLICY } from '../../contracts/src/fellowship.ts';
import { uuidv7 } from '../../security/src/uuidv7.ts';

// Offline finance transaction. No member route can approve, run or transfer a pool.
export async function freezeFellowStatements(db: DatabaseClient,period:string) {
  const funding=(await db.query(`SELECT * FROM editorial.fellowship_funding
    WHERE period=$1 AND approved_at<=now() AND approved_at>=
      (make_date(left(period,4)::int,(right(period,1)::int-1)*3+1,1)+interval '3 months') AT TIME ZONE 'UTC'
    FOR UPDATE`,[period])).rows[0];
  if (!funding) return {state:'held',reason:'missing_approved_closure'};
  if (funding.frozen_at) return {state:'frozen',created:false};
  const facts=(await db.query(`SELECT e.fellow_id,e.specialty,e.measures,e.verified_at,
      m.specialty AS active_specialty,u.status
    FROM editorial.fellowship_evidence e
    JOIN identity.users u ON u.id=e.fellow_id
    LEFT JOIN editorial.memberships m ON m.user_id=e.fellow_id AND m.state='active' AND m.policy_version=$2
    WHERE e.period=$1 ORDER BY e.fellow_id FOR SHARE OF e,u`,[period,FELLOWSHIP_POLICY])).rows;
  if (facts.some(f=>f.status!=='active' || f.specialty!==f.active_specialty || f.verified_at>funding.approved_at)){
    return {state:'held',reason:'evidence_review_required'};
  }
  const projection=projectFellowCompensation({
    currency:funding.currency,financeApproved:true,fundedMinor:Number(funding.funded_minor),
    previous:{period:funding.previous_period,netProfitMinor:Number(funding.prior_profit_minor),closed:true},
    current:{period:funding.period,netProfitMinor:Number(funding.current_profit_minor),closed:true},
    targets:funding.targets,
    evidence:facts.map(f=>({fellowId:f.fellow_id,discipline:f.specialty,measures:f.measures,active:true,verified:true})),
  });
  if(projection.state==='blocked') return projection;
  for (const row of projection.allocations){
    await db.query(`INSERT INTO editorial.fellowship_statements
      (id,period,fellow_id,policy_version,amount_minor,currency,private_rank,score) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
      [uuidv7(),period,row.fellowId,projection.version,row.amountMinor,row.currency,row.rank,row.score]);
  }
  await db.query('UPDATE editorial.fellowship_funding SET frozen_at=now() WHERE period=$1',[period]);
  return {state:'frozen',created:true};
}

// A verified provider receipt is a prerequisite. This operation never initiates a transfer.
export async function reconcileFellowReceipt(db: DatabaseClient,input:{
  statementId:string; amountMinor:number; currency:string; verifiedReference:string;
}) {
  const row=(await db.query(`SELECT id,amount_minor,currency FROM editorial.fellowship_statements
    WHERE id=$1 FOR UPDATE`,[input.statementId])).rows[0];
  if(!row || !Number.isSafeInteger(input.amountMinor) || input.amountMinor<=0 ||
      Number(row.amount_minor)!==input.amountMinor || row.currency!==input.currency ||
      !input.verifiedReference.trim()) throw new Error('payment_mismatch');
  const saved=await db.query(`INSERT INTO editorial.fellowship_settlements(statement_id,transfer_reference)
    VALUES($1,$2) ON CONFLICT DO NOTHING`,[row.id,input.verifiedReference]);
  if(!saved.rowCount && !(await db.query(`SELECT 1 FROM editorial.fellowship_settlements
    WHERE statement_id=$1 AND transfer_reference=$2`,[row.id,input.verifiedReference])).rowCount) {
    throw new Error('duplicate_payment');
  }
  return {state:'reconciled',created:saved.rowCount===1};
}

export async function ownFellowStatements(db: DatabaseClient,actor:string){
  return (await db.query(`SELECT s.period,s.private_rank AS rank,s.score,s.amount_minor::bigint AS amount,
    s.currency,s.policy_version AS version,(r.statement_id IS NOT NULL) AS reconciled
    FROM editorial.fellowship_statements s
    LEFT JOIN editorial.fellowship_settlements r ON r.statement_id=s.id
    WHERE s.fellow_id=$1 ORDER BY s.period DESC LIMIT 20`,[actor])).rows.map(row=>({
      period:row.period,rank:row.rank,score:row.score,amountMinor:Number(row.amount),
      currency:row.currency,version:row.version,reconciled:row.reconciled,
    }));
}
