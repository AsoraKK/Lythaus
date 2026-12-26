import type { Client } from 'pg';
import { consentToMonthlyPartnerLink, revokeMonthlyPartnerConsent, type PartnerLinkKeys }
  from '../../../packages/db/src/monthly-reward-partner-links.ts';
import { issueMonthlyRewardQr } from '../../../packages/db/src/monthly-reward-claims.ts';
import { readBenefits } from './member-benefits.ts';

// This candidate has no live adapter. Only the isolated transaction fixture
// supplies verified keys. Caller input cannot select or configure an adapter.
export interface SyntheticPartnerAdapter {
  keys: PartnerLinkKeys & { syntheticFixture: true };
  selectionRules:string;
  partnerRules:string;
  claimRules:string;
}

export async function ownPartnerActivity(db:Client, actor:string, adapter?:SyntheticPartnerAdapter) {
  // Continue showing a withdrawal control even if an offer has expired or
  // monthly scoring is paused. Never expose email, customer ID or a bearer token.
  const links=(await db.query(`SELECT DISTINCT c.id,c.revision,c.offer_version_id AS "variantId",
      d.title, d.partner_name AS partner, d.consent_disclosure AS disclosure,
      (revoked.consent_id IS NULL) AS active
    FROM trust.monthly_reward_partner_consents c
    LEFT JOIN trust.benefit_offer_descriptions d ON d.offer_version_id=c.offer_version_id
    LEFT JOIN trust.monthly_reward_consent_revocations revoked ON revoked.consent_id=c.id
    WHERE c.subject_user_id=$1 AND NOT EXISTS (
      SELECT FROM trust.monthly_reward_partner_consents later
      WHERE later.binding_id=c.binding_id AND later.revision>c.revision)
    ORDER BY c.id DESC`,[actor])).rows;
  const receipts=(await db.query(`SELECT f.id,d.title,d.partner_name AS partner,f.fulfilled_at AS "fulfilledAt",
       CASE WHEN f.qr_reservation_id IS NOT NULL THEN 'code' ELSE 'invoice' END AS method,
       s.currency,s.saving_minor AS "savingMinor"
    FROM trust.monthly_reward_fulfilments f
    LEFT JOIN trust.benefit_offer_descriptions d ON d.offer_version_id=f.offer_version_id
    LEFT JOIN trust.verified_reward_savings s ON s.fulfilment_id=f.id AND s.reversed_at IS NULL AND s.verified_at<=now()
    WHERE f.subject_user_id=$1 AND f.fulfilled_at<=now() ORDER BY f.fulfilled_at DESC,f.id DESC LIMIT 50`,[actor])).rows;
  return {links,receipts,claimsEnabled:adapter?.keys.syntheticFixture===true};
}

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const validId=(value:unknown):value is string=>typeof value==='string' && uuid.test(value);

export async function partnerCommand(db:Client, actor:string, key:string|null, raw:unknown, adapter?:SyntheticPartnerAdapter){
  if(!validId(key) || typeof raw!=='object' || raw===null) return {state:'invalid'} as const;
  const {action,variantId,consentId,invitationToken,termsVersion,expectedRevision,agree}=raw as Record<string,unknown>;
  const size=Object.keys(raw).length;
  if(action==='revoke' && validId(consentId) && size===2){
    return revokeMonthlyPartnerConsent(db,{subjectId:actor,consentId,idempotencyKey:key});
  }
  if(!adapter || adapter.keys.syntheticFixture!==true) return {state:'pending'} as const;
  if(!validId(variantId)) return {state:'invalid'} as const;
  if(action==='claim' && validId(consentId) && size===3){
    // The claim service encrypts the short-lived token in its own replay
    // record. Never place the plaintext response in generic idempotency storage.
    return issueMonthlyRewardQr(db,{subjectId:actor,variantId,consentId,idempotencyKey:key,
      keys:adapter.keys,rulesVersion:adapter.claimRules});
  }
  if(action==='link' && size===6 && agree===true && typeof invitationToken==='string' &&
    typeof termsVersion==='string' && Number.isSafeInteger(expectedRevision) && Number(expectedRevision)>=0){
    const eligible=await readBenefits(db,actor,adapter.selectionRules);
    if(!eligible.offers.some(o=>o.id===variantId && o.termsVersion===termsVersion &&
        (o.status==='selected'||o.status==='included'))) return {state:'unavailable'} as const;
    const result=await consentToMonthlyPartnerLink(db,{
      subjectId:actor,invitationToken,termsVersion,expectedRevision:Number(expectedRevision),
      idempotencyKey:key,rulesVersion:adapter.partnerRules,keys:adapter.keys,
    });
    if(result.state==='linked' && !(await db.query(`SELECT 1 FROM trust.monthly_reward_partner_consents
          WHERE subject_user_id=$1 AND id=$2 AND offer_version_id=$3`,[actor,result.id,variantId])).rowCount) {
      // Rolling back is essential when two different offers share a terms label.
      throw new Error('monthly_partner_invitation_unavailable');
    }
    return {state:result.state};
  }
  return {state:'invalid'} as const;
}
