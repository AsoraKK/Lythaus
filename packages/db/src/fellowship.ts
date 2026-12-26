import type { DatabaseClient } from './index.ts';
import {
  FELLOWSHIP_POLICY, FELLOWSHIP_SPECIALTIES, FellowshipRefusal,
  canonicalReportText, parseAppeal, parseApplication, parseArticle, parseReview, requireId,
} from '../../contracts/src/fellowship.ts';
import { uuidv7 } from '../../security/src/uuidv7.ts';

const missing = () => new FellowshipRefusal('fellowship_item_unavailable', 404);
const conflict = () => new FellowshipRefusal('fellowship_state_changed', 409);

async function memberLock(db: DatabaseClient, actor: string) {
  if (!(await db.query(`SELECT 1 FROM identity.users WHERE id=$1 AND status='active' FOR UPDATE`, [actor])).rowCount) throw missing();
}

const noBlock = `NOT EXISTS (SELECT 1 FROM social.blocks b
   WHERE (b.blocker_id=a.user_id AND b.blocked_id=r.reviewer_id)
      OR (b.blocked_id=a.user_id AND b.blocker_id=r.reviewer_id))`;

async function fillPanel(db: DatabaseClient, id: string) {
  // A shortage leaves the application open. No self-review, repeat voter or
  // original-panel member can break a tie. Operators can retry after vetting.
  await db.query(`INSERT INTO editorial.fellowship_assignments(application_id, reviewer_id, state)
      SELECT a.id, r.reviewer_id, 'assigned'
      FROM editorial.fellowship_applications a
      JOIN editorial.fellowship_reviewers r ON r.specialty=a.specialty AND r.active
      JOIN identity.users u ON u.id=r.reviewer_id AND u.status='active'
      WHERE a.id=$1 AND a.state='submitted' AND a.user_id<>r.reviewer_id AND ${noBlock}
        AND NOT EXISTS(SELECT 1 FROM editorial.fellowship_assignments x
          WHERE x.reviewer_id=r.reviewer_id AND x.application_id IN (a.id, a.appeal_of))
      ORDER BY random()
      LIMIT (SELECT greatest(0,3-count(*)) FROM editorial.fellowship_assignments WHERE application_id=$1 AND state<>'recused')`, [id]);
}

export async function refreshFellowshipPanel(db: DatabaseClient, id: string) {
  const locked = await db.query(`SELECT id FROM editorial.fellowship_applications WHERE id=$1 AND specialty IS NOT NULL
      AND state='submitted' FOR UPDATE`, [id]);
  if (!locked.rowCount) throw missing();
  await db.query(`UPDATE editorial.fellowship_assignments x SET state='recused'
    WHERE x.application_id=$1 AND x.state='assigned' AND NOT EXISTS (
      SELECT 1 FROM editorial.fellowship_applications a JOIN editorial.fellowship_reviewers r ON r.specialty=a.specialty
      JOIN identity.users u ON u.id=r.reviewer_id AND u.status='active'
      WHERE a.id=x.application_id AND r.active AND r.reviewer_id=x.reviewer_id AND ${noBlock})`, [id]);
  await fillPanel(db, id);
}

export async function submitFellowship(db: DatabaseClient, actor: string, raw: unknown, appealOf?: string) {
  await memberLock(db, actor);
  const decision = await db.query(`SELECT state FROM editorial.memberships WHERE user_id=$1`, [actor]);
  if (decision.rows.length) throw conflict(); // never overwrite a legacy record or revive a revocation
  const latest = (await db.query(`SELECT id,state,specialty,appeal_of FROM editorial.fellowship_applications
    WHERE user_id=$1 AND specialty IS NOT NULL ORDER BY created_at DESC,id DESC LIMIT 1 FOR UPDATE`, [actor])).rows[0];
  if (latest?.state === 'submitted') throw conflict();
  const id = uuidv7();
  if (appealOf != null) {
    const statement = parseAppeal(raw);
    if (latest?.id !== requireId(appealOf) || latest.state !== 'declined' || latest.appeal_of) throw missing();
    await db.query(`INSERT INTO editorial.fellowship_applications (id,user_id,specialty,appeal_of,appeal_statement)
      VALUES($1,$2,$3,$4,$5)`, [id, actor, latest.specialty, appealOf, statement]);
  } else {
    const request = parseApplication(raw);
    await db.query('INSERT INTO editorial.fellowship_applications (id,user_id,specialty) VALUES($1,$2,$3)', [id,actor,request.specialty]);
    for (const sample of request.samples) {
      await db.query('INSERT INTO editorial.fellowship_samples (id,application_id,title,url) VALUES($1,$2,$3,$4)',
        [uuidv7(), id, sample.title, sample.url]);
    }
  }
  await fillPanel(db,id);
  return { id, state:'submitted' };
}

export async function reviewFellowship(db: DatabaseClient, actor: string, id: string, raw: unknown) {
  const review = parseReview(raw);
  const app = (await db.query(`SELECT a.user_id,a.specialty FROM editorial.fellowship_applications a
    JOIN editorial.fellowship_assignments x ON x.application_id=a.id AND x.state='assigned'
    JOIN editorial.fellowship_reviewers r ON r.reviewer_id=x.reviewer_id AND r.specialty=a.specialty AND r.active
    JOIN identity.users u ON u.id=r.reviewer_id AND u.status='active'
    JOIN identity.users applicant ON applicant.id=a.user_id AND applicant.status='active'
    WHERE a.id=$1 AND a.state='submitted' AND a.user_id<>$2 AND x.reviewer_id=$2 AND ${noBlock}
    AND editorial.lock_fellowship_reviewer(r.reviewer_id, r.specialty)
    FOR UPDATE OF a,x FOR SHARE OF u,applicant`, [requireId(id),actor])).rows[0];
  if (!app) throw missing();
  await db.query(`UPDATE editorial.fellowship_assignments SET state=$3
    WHERE application_id=$1 AND reviewer_id=$2`,[id,actor,review.outcome==='recuse'?'recused':'reviewed']);
  if (review.outcome==='recuse') {
    await fillPanel(db,id);
    return { recorded:true };
  }
  await db.query(`INSERT INTO editorial.fellowship_votes(id,application_id,reviewer_id,outcome,reason)
    VALUES($1,$2,$3,$4,$5)`,[uuidv7(),id,actor,review.outcome,review.reason]);
  const votes = (await db.query(`SELECT v.outcome FROM editorial.fellowship_votes v
    JOIN editorial.fellowship_assignments x ON x.application_id=v.application_id AND x.reviewer_id=v.reviewer_id
    WHERE v.application_id=$1 AND x.state='reviewed'`,[id])).rows;
  if (votes.length === 3) {
    const admitted = votes.filter(v=>v.outcome==='accept').length>=2;
    await db.query(`UPDATE editorial.fellowship_applications SET state=$2,resolved_at=now() WHERE id=$1`,[id,admitted?'accepted':'declined']);
    if (admitted) {
      await db.query('SELECT editorial.record_fellowship_admission($1,$2)', [id,uuidv7()]);
    }
  }
  return { recorded:true };
}

export async function readFellowship(db: DatabaseClient, actor: string) {
  const membership = (await db.query(`SELECT state, specialty FROM editorial.memberships
    WHERE user_id=$1 AND policy_version=$2`,[actor,FELLOWSHIP_POLICY])).rows[0] ?? null;
  const application = (await db.query(`SELECT a.id,a.state,a.specialty,(appeal_of IS NOT NULL) AS appeal,
     CASE WHEN a.state='declined' THEN (SELECT json_agg(v.reason ORDER BY v.id)
       FROM editorial.fellowship_votes v WHERE v.application_id=a.id) END AS feedback
     FROM editorial.fellowship_applications a WHERE a.user_id=$1 AND a.specialty IS NOT NULL
     ORDER BY a.created_at DESC,a.id DESC LIMIT 1`,[actor])).rows[0] ?? null;
  const assignments = (await db.query(`SELECT a.id,a.specialty,a.appeal_statement AS "appealStatement",
    (SELECT json_agg(json_build_object('title',p.title,'url',p.url) ORDER BY p.id)
     FROM editorial.fellowship_samples p WHERE p.application_id=coalesce(a.appeal_of,a.id)) AS samples
    FROM editorial.fellowship_assignments x
    JOIN editorial.fellowship_applications a ON a.id=x.application_id AND a.state='submitted'
    JOIN editorial.fellowship_reviewers r ON r.reviewer_id=x.reviewer_id AND r.specialty=a.specialty AND r.active
    WHERE x.reviewer_id=$1 AND x.state='assigned' AND a.user_id<>$1 AND ${noBlock}
    ORDER BY a.created_at,a.id LIMIT 12`,[actor])).rows;
  const reports = (await db.query(`SELECT h.id,v.title,v.version,(l.revision_id IS NOT NULL) AS released
    FROM editorial.fellowship_reports h
    JOIN LATERAL (SELECT id,title,version FROM editorial.fellowship_revisions
      WHERE report_id=h.id ORDER BY version DESC LIMIT 1) v ON true
    LEFT JOIN editorial.fellowship_releases l ON l.revision_id=v.id
    WHERE h.author_id=$1 ORDER BY h.created_at DESC,h.id DESC LIMIT 50`,[actor])).rows;
  return { membership, application, assignments, reports, specialties: FELLOWSHIP_SPECIALTIES };
}

export async function submitReport(db: DatabaseClient, actor: string, raw: unknown, existingId?: string) {
  const article = parseArticle(raw,existingId != null);
  await memberLock(db, actor);
  const member = (await db.query('SELECT editorial.lock_fellowship_member($1) AS specialty',[actor])).rows[0];
  if (!member?.specialty) throw new FellowshipRefusal('fellowship_required',403);
  const id = existingId ? requireId(existingId) : uuidv7();
  if (existingId) {
    if (!(await db.query(`SELECT 1 FROM editorial.fellowship_reports
      WHERE id=$1 AND author_id=$2 AND specialty=$3`,[id,actor,member.specialty])).rowCount) throw missing();
    const latest = (await db.query(`SELECT v.version,l.revision_id FROM editorial.fellowship_revisions v
      LEFT JOIN editorial.fellowship_releases l ON l.revision_id=v.id
      WHERE v.report_id=$1 ORDER BY v.version DESC LIMIT 1`,[id])).rows[0];
    if (latest?.version !== article.previousVersion || !latest.revision_id) throw conflict();
  } else {
    await db.query(`INSERT INTO editorial.fellowship_reports (id,author_id,specialty)
      VALUES($1,$2,$3)`,[id,actor,member.specialty]);
  }
  const version = article.previousVersion+1;
  await db.query(`INSERT INTO editorial.fellowship_revisions
    (id,report_id,version,title,article,method,sources,disclosures,correction)
    VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)`,
    [uuidv7(),id,version,article.title,article.article,article.method,
     JSON.stringify(article.sources),article.disclosures,article.correction]);
  // No client-made article sets a post, declaration, publication date or release.
  return {id,version,state:'held'};
}

export async function readOwnReport(db: DatabaseClient, reportId: string, actor: string) {
  const row = (await db.query(`SELECT h.id,h.specialty,v.version,v.title,v.article,v.method,v.sources,
      v.disclosures,v.correction,(l.revision_id IS NOT NULL) AS released
    FROM editorial.fellowship_reports h
    JOIN editorial.fellowship_revisions v ON v.report_id=h.id
    LEFT JOIN editorial.fellowship_releases l ON l.revision_id=v.id
    WHERE h.id=$1 AND h.author_id=$2 ORDER BY v.version DESC LIMIT 1`,
    [requireId(reportId),actor])).rows[0];
  if (!row) throw missing();
  return row;
}

export async function readReport(db: DatabaseClient, reportId: string, viewer: string|null) {
  const id = requireId(reportId);
  // Choose the most recent release before checking safety. Never substitute a
  // superseded version if the current post is private, deleted, blocked or stale.
  const row = (await db.query(`SELECT v.version,v.title,v.article,v.method,v.sources,v.disclosures,v.correction,
      h.specialty, u.display_name AS byline, l.published_at AS "publishedAt", p.body
    FROM editorial.fellowship_reports h
    JOIN LATERAL (SELECT revision_id,post_id,published_at FROM editorial.fellowship_releases
      JOIN editorial.fellowship_revisions current_revision ON current_revision.id=revision_id
      WHERE current_revision.report_id=h.id ORDER BY current_revision.version DESC LIMIT 1) l ON true
    JOIN editorial.fellowship_revisions v ON v.id=l.revision_id
    JOIN editorial.memberships m ON m.user_id=h.author_id AND m.state='active' AND m.policy_version=$3 AND m.specialty=h.specialty
    JOIN identity.users u ON u.id=h.author_id AND u.status='active'
    JOIN social.profiles profile ON profile.user_id=u.id AND profile.public_visibility AND profile.moderation_state='allowed'
    JOIN content.posts p ON p.id=l.post_id AND p.author_id=h.author_id
    JOIN content.content_declarations d ON d.post_id=p.id
    WHERE h.id=$1 AND l.published_at<=now() AND p.published_at<=now() AND p.moderation_state='allowed'
      AND p.visibility='public' AND p.deleted_at IS NULL AND p.declared_creation_mode='human'
      AND d.declared_creation_mode='human' AND d.public_label='Human-authored'
      AND NOT d.declaration_conflict AND NOT d.review_required
      AND NOT EXISTS (SELECT FROM social.blocks WHERE
        (blocker_id=$2 AND blocked_id=h.author_id) OR (blocked_id=$2 AND blocker_id=h.author_id))
      AND NOT EXISTS (SELECT FROM social.mutes WHERE muter_id=$2 AND muted_id=h.author_id)`,
      [id,viewer,FELLOWSHIP_POLICY])).rows[0];
  if (!row || canonicalReportText(row as Parameters<typeof canonicalReportText>[0]) !== row.body) throw missing();
  const {body: _body,...report} = row;
  return {id,...report,canonicalPath:'/reports/'+id};
}
