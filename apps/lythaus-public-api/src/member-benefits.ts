import type {Client} from 'pg';
import { monthlyRewardSnapshotConfiguration } from '../../../packages/db/src/monthly-reward-snapshots.ts';
import { readOwnMonthlyRewardSelections, selectMonthlyReward } from '../../../packages/db/src/monthly-reward-selections.ts';
import { nextReputationMonth, reputationLevelForMonthlyScore } from '../../../packages/contracts/src/monthly-reputation-policy.ts';
import { selectionAvailability, totalVerifiedSavings } from '../../../packages/contracts/src/member-benefits.ts';
import { uuidv7 } from '../../../packages/security/src/uuidv7.ts';

export async function yearInReview(db:Client,actor:string,year:number,snapshotRules:string|undefined,commerce:boolean){
  const rules=await monthlyRewardSnapshotConfiguration(db,snapshotRules);
  const months:{effectiveMonth:string; level:number}[]=[];
  if(rules?.mode==='confirmed'){
    if(!(await db.query('SELECT trust.lock_monthly_reward_subject($1) AS allowed',[actor])).rows[0]?.allowed){
      throw new Error('monthly_reward_subject_unavailable');
    }
    const rows=await db.query(`SELECT DISTINCT ON (effective_month)
      to_char(effective_month,'YYYY-MM') AS month,to_char(source_month,'YYYY-MM') AS source,
      source_score,level,policy_version,rules_version
      FROM trust.monthly_reward_snapshots WHERE subject_user_id=$1 AND mode='confirmed'
        AND effective_month>=make_date($2,1,1) AND effective_month<make_date($2+1,1,1)
        AND effective_month<=date_trunc('month',clock_timestamp() AT TIME ZONE 'UTC')::date
      ORDER BY effective_month,revision DESC LIMIT 12`,[actor,year]);
    for(const row of rows.rows){
      if (row.policy_version!==rules.policy_version || row.rules_version!==rules.version ||
          row.source<rules.first_source_month.toISOString().slice(0,7)) continue;
      if(nextReputationMonth(row.source)!==row.month || reputationLevelForMonthlyScore(row.source_score)!==row.level){
        throw new Error('monthly_reward_snapshot_integrity_failed');
      }
      months.push({effectiveMonth:row.month,level:row.level});
    }
  }
  const receipts=commerce ? (await db.query<{id:string;currency:string;savingMinor:number}>(`SELECT f.id,s.currency,s.saving_minor AS "savingMinor"
    FROM trust.monthly_reward_fulfilments f JOIN trust.verified_reward_savings s ON s.fulfilment_id=f.id
    WHERE f.subject_user_id=$1 AND f.effective_month>=make_date($2,1,1) AND f.effective_month<make_date($2+1,1,1)
      AND s.verified_at<=now() AND s.reversed_at IS NULL ORDER BY f.id LIMIT 10001`,[actor,year])).rows : [];
  if(receipts.length>10000) throw new Error('monthly_report_resource_limit_exceeded');
  return {year,months,savings:totalVerifiedSavings(receipts),verifiedReceipts:receipts.length};
}

const catalogue = `SELECT o.id,o.family_id AS family,o.terms_version AS "termsVersion",
    o.required_level AS level,o.ends_at AS "endsAt",d.partner_name AS partner,
    d.title,d.regions,d.public_terms AS terms,d.affiliate_disclosure AS "affiliateDisclosure",
    d.consent_disclosure AS "consentDisclosure",d.discount_basis_points AS "discountBasisPoints"
    FROM trust.monthly_reward_offer_versions o
    JOIN trust.benefit_offer_descriptions d ON d.offer_version_id=o.id AND d.approved_at<=clock_timestamp()
    JOIN trust.monthly_reward_offer_availability a ON a.offer_version_id=o.id AND a.state='active'
    WHERE o.approved_at<=clock_timestamp() AND o.starts_at<=clock_timestamp() AND o.ends_at>clock_timestamp()`;

export async function readBenefits(db:Client,subjectId:string,rulesVersion?:string){
  const info=await readOwnMonthlyRewardSelections(db,{subjectId,rulesVersion});
  if(info.state!=='ready' || info.rewardMaximumLevel===null) return {state:'pending',offers:[]};
  const options=await db.query(catalogue+' ORDER BY o.required_level,d.title,o.id LIMIT 100');
  return {state:'ready',revision:info.revision,tier:info.subscriptionTier,level:info.rewardMaximumLevel,
    offers:options.rows.map(({family,...option})=>({...option,status:selectionAvailability({
      tier:info.subscriptionTier,maximum:info.rewardMaximumLevel!,family,level:option.level,
      variant:option.id,selections:info.selections,
    })}))};
}

export async function chooseBenefit(db:Client,subjectId:string,body:unknown,rulesVersion?:string){
  if(!body || typeof body!=='object') return {state:'invalid'};
  const {variantId,termsVersion,expectedRevision,acceptTerms}=body as Record<string,unknown>;
  if(!rulesVersion || Object.keys(body).length!==4 || acceptTerms!==true || typeof variantId!=='string'
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(variantId)
    || typeof termsVersion!=='string' || !Number.isSafeInteger(expectedRevision) || Number(expectedRevision)<0){
    return {state:'invalid'};
  }
  // Re-check active terms in the same transaction. The existing selection
  // policy locks snapshots, membership, revision, family, level and availability.
  if(!(await db.query(catalogue+' AND o.id=$1 AND o.terms_version=$2',[variantId,termsVersion])).rowCount){
    return {state:'unavailable'};
  }
  const result=await selectMonthlyReward(db,{
    subjectId,rulesVersion,variantId,termsVersion,expectedRevision:Number(expectedRevision),idempotencyKey:uuidv7(),
  });
  return {state:result.state};
}
