import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { uuidv7, encryptField, hmacLookup } from '@lythaus/security';
import { readBenefits, chooseBenefit, yearInReview } from '../../lythaus-public-api/src/member-benefits.ts';
import { ownPartnerActivity, partnerCommand } from '../../lythaus-public-api/src/partner-claims.ts';
import { inviteMonthlyPartnerLink } from '../../../packages/db/src/monthly-reward-partner-links.ts';
import { fulfilMonthlyReward } from '../../../packages/db/src/monthly-reward-claims.ts';

// Runs only inside the existing disposable PostgreSQL 17 selection harness.
export function registerBenefitCases(f) {
  test('member offers, explicit consent, code, verified receipt, annual savings and withdrawal isolation',async()=>{
    const {tx,sql,selectionRules,partnerRules,keys,snapshotVersion}=f;
    const claimRules='synthetic-claims-v1';
    const adapter={selectionRules,partnerRules,claimRules,keys};
    const proposal=readFileSync(new URL('../../../database/planetscale/proposals/member_benefits.sql',import.meta.url),'utf8');
    await sql(proposal.replace('BEGIN;','').replace('COMMIT;',''));
    try{
      const access=await tx(client=>client.query(`SELECT
        has_table_privilege(current_user,'trust.benefit_offer_descriptions','SELECT') AS read_terms,
        has_table_privilege(current_user,'trust.verified_reward_savings','INSERT') AS award_savings`));
      assert.deepEqual(access.rows[0],{read_terms:true,award_savings:false});
      const partner=uuidv7(),operator=await f.person(),actor=await f.person('free',false),other=await f.person();
      const email='synthetic-member-'+actor+'@example.invalid';
      const enc=await encryptField(email,keys.encryptionKey,keys.keyVersion);
      await sql(`INSERT INTO identity.email_credentials
        (user_id,email_ciphertext,email_lookup_hmac,encryption_key_version,hmac_key_version,password_hash,verified_at)
        VALUES ($1,convert_to($2,'utf8'),decode($3,'base64'),$4,$4,'{}'::jsonb,'2026-07-01')`,
        [actor,enc.ciphertext,hmacLookup(email,keys.hmacKey),keys.keyVersion]);
      await f.snapshot(actor);
      const {id:variantId}=await f.offer(3,{partner});
      await sql(`INSERT INTO trust.monthly_reward_partner_operators (partner_id,user_id,active,scopes)
        VALUES ($1,$2,true,ARRAY['link:invite','eligibility:read','claim:consume'])`,[partner,operator]);
      await sql(`INSERT INTO trust.monthly_reward_fulfilment_terms
        (offer_version_id,usage_period,usage_limit,signed_usage_reference,approved_by,approved_at)
        VALUES ($1,'entitlement_month',1,'synthetic',$2,'2026-07-01')`,[variantId,f.reviewer()]);
      await sql('INSERT INTO trust.monthly_reward_inventory (offer_version_id,available_units) VALUES ($1,1)',[variantId]);
      const catalogue=()=>tx(db=>readBenefits(db,actor,selectionRules));
      assert.equal((await catalogue()).offers.length,0);
      await sql(`INSERT INTO trust.benefit_offer_descriptions
        (offer_version_id,partner_name,title,public_terms,regions,affiliate_disclosure,consent_disclosure,
         discount_basis_points,approved_by,approved_at)
        VALUES ($1,'Fixture','Offer','Terms','Test region','No affiliate income','Consent required',2000,$2,now())`,
        [variantId,f.reviewer()]);
      const before=await catalogue();
      assert.equal(before.level,3);
      const offer=before.offers[0];
      assert.equal(offer.status,'selectable');
      assert.equal(offer.discountBasisPoints,2000);
      assert(!JSON.stringify(offer).includes('signed_terms_reference'));
      const input={variantId,termsVersion:offer.termsVersion,expectedRevision:before.revision,acceptTerms:true};
      assert.equal((await tx(db=>chooseBenefit(db,actor,{...input,acceptTerms:false},selectionRules))).state,'invalid');
      assert.equal((await tx(db=>chooseBenefit(db,actor,input,selectionRules))).state,'selected');
      assert.equal((await catalogue()).offers[0].status,'selected');
      const active=()=>tx(db=>ownPartnerActivity(db,actor,adapter));
      const op=(body,key=uuidv7())=>tx(db=>partnerCommand(db,actor,key,body,adapter));
      assert.equal((await active()).links.length,0);
      const invitation=await tx(db=>inviteMonthlyPartnerLink(db,{partnerId:partner,operatorId:operator,variantId,email,
        customerReference:actor,idempotencyKey:uuidv7(),rulesVersion:partnerRules,keys}));
      const link={action:'link',variantId,invitationToken:invitation.token,termsVersion:offer.termsVersion,expectedRevision:0,agree:true};
      assert.equal((await tx(db=>partnerCommand(db,actor,uuidv7(),link))).state,'pending');
      assert.equal((await op({...link,agree:false})).state,'invalid');
      assert.equal((await op(link)).state,'linked');
      const consentId=(await active()).links[0].id;
      const issue={action:'claim',variantId,consentId},key=uuidv7();
      const code=await op(issue,key);
      assert.equal(code.state,'issued');
      assert.equal((await op(issue,key)).token,code.token);
      assert.equal((await active()).receipts.length,0);
      const receipt=await tx(db=>fulfilMonthlyReward(db,{partnerId:partner,operatorId:operator,variantId,
        idempotencyKey:uuidv7(),qrToken:code.token,rulesVersion:claimRules,keys}));
      assert.equal((await op(issue,key)).state,'consumed');
      await sql(`INSERT INTO trust.verified_reward_savings(fulfilment_id,currency,saving_minor,verified_at)
        VALUES($1,'USD',350,now())`,[receipt.id]);
      const history=await active();
      assert.equal(history.receipts[0].savingMinor,350);
      assert(!JSON.stringify(history).includes(email) && !JSON.stringify(history).includes(code.token));
      const year=(await sql(`SELECT EXTRACT(year FROM clock_timestamp() AT TIME ZONE 'UTC')::integer AS year`)).rows[0].year;
      const summary=()=>tx(db=>yearInReview(db,actor,year,snapshotVersion,true));
      const first=await summary();
      assert.deepEqual(first.savings,[{currency:'USD',savingMinor:350}]);
      assert.equal(first.months[0].level,5);
      assert.equal((await tx(db=>ownPartnerActivity(db,other))).receipts.length,0);
      await sql('UPDATE trust.verified_reward_savings SET reversed_at=now() WHERE fulfilment_id=$1',[receipt.id]);
      assert.deepEqual((await summary()).savings,[]);
      assert.equal((await tx(db=>partnerCommand(db,actor,uuidv7(),{action:'revoke',consentId}))).state,'revoked');
      assert.equal((await active()).links[0].active,false);
      assert.notEqual((await op(issue)).state,'issued');
    } finally {
      await sql('DROP TABLE trust.verified_reward_savings,trust.benefit_offer_descriptions');
    }
  });
}
