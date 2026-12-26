import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { uuidv7 } from '../../../packages/security/src/uuidv7.ts';
import { parseArticle, canonicalReportText } from '../../../packages/contracts/src/fellowship.ts';
import { freezeFellowStatements, ownFellowStatements, reconcileFellowReceipt } from '../../../packages/db/src/fellowship-compensation.ts';
import { readFellowship, submitFellowship, reviewFellowship, submitReport, readReport, readOwnReport } from '../../../packages/db/src/fellowship.ts';

test('specialist recusal, refusal, fresh appeal, held drafts and exact public revisions', async () => {
  const url = new URL(process.env.FELLOWSHIP_LOCAL_PG17);
  assert.equal(url.hostname,'127.0.0.1');
  assert.equal(url.pathname,'/fellowship_fixture');
  const db = new pg.Client({connectionString:url.href,ssl:false});
  await db.connect();
  try {
    assert.match((await db.query('SHOW server_version_num')).rows[0].server_version_num,/^17/);
    const ddl = readFileSync('database/planetscale/proposals/fellowship.sql','utf8');
    await db.query(ddl.replace('COMMIT;',''));
    const people = Array.from({length:9},()=>uuidv7());
    const [author,outsider,...reviewers] = people;
    await db.query(`INSERT INTO identity.users(id,display_name) SELECT unnest($1::uuid[]),'Author'`,[people]);
    await db.query(`INSERT INTO social.profiles(user_id) VALUES($1)`,[author]);
    const request = {specialty:'Journalism',samples:[{title:'Work',url:'https://example.org/work'}]};
    await db.query(`INSERT INTO editorial.fellowship_reviewers(reviewer_id,specialty,active)
      SELECT unnest($1::uuid[]),'Journalism',true`,[[author,...reviewers]]);
    await db.query('SET LOCAL ROLE lythaus_runtime');
    const rights=(await db.query(`SELECT
      has_table_privilege(current_user,'editorial.memberships','INSERT') AS admit,
      has_table_privilege(current_user,'editorial.fellowship_reviewers','UPDATE') AS commission,
      has_table_privilege(current_user,'editorial.applications','SELECT') AS history,
      has_table_privilege(current_user,'editorial.fellowship_releases','INSERT') AS publish`)).rows[0];
    assert.deepEqual(rights,{admit:false,commission:false,history:false,publish:false});
    const application = await submitFellowship(db,author,request);
    const panel = async id => (await db.query(`SELECT reviewer_id FROM editorial.fellowship_assignments
      WHERE application_id=$1 AND state='assigned'`,[id])).rows.map(r=>r.reviewer_id);
    const initial = await panel(application.id);
    assert.equal(initial.length,3);
    assert(!initial.includes(author));
    const vote = outcome=>({outcome,reason:'Evidence assessed',independent:true});
    await assert.rejects(submitFellowship(db,author,request), /state_changed/);
    for (const actor of [author,outsider]) await assert.rejects(reviewFellowship(db,actor,application.id,vote('accept')),/unavailable/);
    await reviewFellowship(db,initial[0],application.id,{outcome:'recuse'});
    const first = await panel(application.id);
    assert.equal(first.length,3);
    assert(!first.includes(initial[0]));
    for (const actor of first) {
      await reviewFellowship(db,actor,application.id,vote('decline'));
      await assert.rejects(reviewFellowship(db,actor,application.id,vote('accept')), /unavailable/);
    }
    const decision = await readFellowship(db,author);
    assert.equal(decision.application.state,'declined');
    assert.equal(decision.application.feedback.length,3);
    const appeal = await submitFellowship(db,author,{statement:'Review the original sources'},application.id);
    const second = await panel(appeal.id);
    assert.equal(second.length,3);
    for (const actor of second) {
      assert(![...initial,...first].includes(actor));
      const assignments = (await readFellowship(db,actor)).assignments;
      assert.deepEqual(assignments[0].samples,request.samples);
      assert(!JSON.stringify(assignments).includes(author));
      await reviewFellowship(db,actor,appeal.id,vote('accept'));
    }
    assert.equal((await readFellowship(db,author)).membership.specialty,'Journalism');
    const raw={title:'Investigation',article:'Reporting',method:'Interviews',disclosures:'None',
      sources:request.samples,humanAuthored:true};
    await assert.rejects(submitReport(db,outsider,raw),/required/);
    const draft=await submitReport(db,author,raw);
    assert.equal((await readOwnReport(db,draft.id,author)).article,raw.article);
    await assert.rejects(readOwnReport(db,draft.id,outsider),/unavailable/);
    const read = (actor=null)=>readReport(db,draft.id,actor);
    await assert.rejects(read(), /unavailable/);
    const release = async (data,version) => {
      await db.query('RESET ROLE');
      const post=uuidv7();
      const body=canonicalReportText(parseArticle(data,version>1));
      await db.query(`INSERT INTO content.posts(id,author_id,body,declared_creation_mode,moderation_state,published_at)
        VALUES($1,$2,$3,'human','allowed',now())`,[post,author,body]);
      await db.query(`INSERT INTO content.content_declarations(post_id,declared_creation_mode,public_label)
        VALUES($1,'human','Human-authored')`,[post]);
      await db.query(`INSERT INTO editorial.fellowship_releases(revision_id,post_id)
        SELECT id,$2 FROM editorial.fellowship_revisions WHERE report_id=$1 AND version=$3`,[draft.id,post,version]);
      await db.query('SET LOCAL ROLE lythaus_runtime');
      return post;
    };
    await release(raw,1);
    assert.equal((await read()).canonicalPath,'/reports/'+draft.id);
    await db.query('RESET ROLE');
    await db.query('INSERT INTO social.mutes(muter_id,muted_id) VALUES ($1,$2)',[outsider,author]);
    await db.query('SET LOCAL ROLE lythaus_runtime');
    await assert.rejects(read(outsider),/unavailable/);
    const update={...raw,previousVersion:1,article:'Corrected',correction:'Date amended'};
    await submitReport(db,author,update,draft.id);
    await assert.rejects(submitReport(db,author,update,draft.id),/state_changed/);
    assert.equal((await read()).version,1);
    const post = await release(update,2);
    assert.equal((await read()).correction,'Date amended');
    await db.query('RESET ROLE');
    await db.query('UPDATE content.content_declarations SET review_required=true WHERE post_id=$1',[post]);
    await assert.rejects(read(),/unavailable/);
    await db.query('UPDATE content.content_declarations SET review_required=false WHERE post_id=$1',[post]);
    await db.query("UPDATE content.posts SET body='changed' WHERE id=$1",[post]);
    await assert.rejects(read(),/unavailable/);
    assert.equal((await db.query('SELECT count(*)::integer n FROM trust.reputation_events WHERE subject_user_id=$1',[author])).rows[0].n,0);
    const finance=readFileSync('database/planetscale/proposals/fellowship_compensation.sql','utf8');
    await db.query(finance.replace('BEGIN;','').replace('COMMIT;',''));
    assert.equal((await freezeFellowStatements(db,'2026-Q2')).state,'held');
    const measures={originalWork:4,quality:4,peerSupport:4,constructiveParticipation:4};
    await db.query(`INSERT INTO editorial.fellowship_funding(period,previous_period,currency,
      prior_profit_minor,current_profit_minor,funded_minor,approved_at,finance_reference,targets)
      VALUES ('2026-Q2','2026-Q1','USD',20000,19000,3000,'2026-07-10','synthetic-funding',$1)`,
      [JSON.stringify({Journalism:measures})]);
    await db.query(`INSERT INTO editorial.fellowship_evidence(period,fellow_id,specialty,measures,verified_at,review_reference)
      VALUES ('2026-Q2',$1,'Journalism',$2,'2026-07-02','synthetic-review')`,[author,JSON.stringify(measures)]);
    assert.deepEqual(await freezeFellowStatements(db,'2026-Q2'),{state:'frozen',created:true});
    assert.deepEqual(await freezeFellowStatements(db,'2026-Q2'),{state:'frozen',created:false});
    await db.query('SET LOCAL ROLE lythaus_runtime');
    assert.equal((await db.query(`SELECT has_column_privilege(current_user,'editorial.fellowship_settlements',
      'transfer_reference','SELECT') AS allowed`)).rows[0].allowed,false);
    assert.deepEqual(await ownFellowStatements(db,outsider),[]);
    const original=(await ownFellowStatements(db,author))[0];
    assert.equal(original.amountMinor,3000);
    assert.equal(original.reconciled,false);
    await db.query('RESET ROLE');
    const statementId=(await db.query('SELECT id FROM editorial.fellowship_statements')).rows[0].id;
    const receipt={statementId,currency:'USD',amountMinor:3000,verifiedReference:'synthetic-receipt'};
    await assert.rejects(reconcileFellowReceipt(db,{...receipt,amountMinor:4}),/payment_mismatch/);
    assert.equal((await reconcileFellowReceipt(db,receipt)).created,true);
    assert.equal((await reconcileFellowReceipt(db,receipt)).created,false);
    await assert.rejects(reconcileFellowReceipt(db,{...receipt,verifiedReference:'duplicate'}),/duplicate_payment/);
    assert.equal((await ownFellowStatements(db,author))[0].reconciled,true);
    await db.query("UPDATE identity.users SET status='deleted', deleted_at=now() WHERE id=$1",[author]);
    await assert.rejects(readOwnReport(db,draft.id,author),/unavailable/);
    assert.equal((await db.query('SELECT * FROM editorial.membership_events WHERE user_id=$1',[author])).rowCount,0);
  } finally {
    await db.query('ROLLBACK');
    await db.end();
  }
});
