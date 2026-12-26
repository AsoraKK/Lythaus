import type { Client } from 'pg';
import { allowOffer } from './offer-visibility.ts';
import type { KeysetCursor } from '../../../packages/contracts/src/keyset-cursor.ts';
import { encodeCursor } from '../../../packages/contracts/src/keyset-cursor.ts';
import { FEED_AUTHOR_FIELDS, FEED_AUTHOR_JOINS } from './feed-author-projection.ts';
import { discoveryOptions, rankDiscovery } from './discovery-policy.ts';

export async function readSettings(db: Client, viewer: string) {
  const row = (
    await db.query('SELECT settings,revision FROM feed.discovery_preferences WHERE user_id=$1', [viewer])
  ).rows[0];
  return { settings: discoveryOptions(row?.settings ?? {}), revision: row?.revision ?? 0 };
}

export async function changeSettings(db: Client, viewer: string, data: Record<string, unknown>) {
  const settings = discoveryOptions(data.settings);
  const revision = data.revision;
  if (!Number.isSafeInteger(revision) || Number(revision) < 0 || JSON.stringify(settings).length > 24000)
    throw new Error('invalid_discovery_preferences');
  const result =
    revision === 0
      ? await db.query(
          `INSERT INTO feed.discovery_preferences(user_id,settings)
        VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING revision`,
          [viewer, settings],
        )
      : await db.query(
          `UPDATE feed.discovery_preferences SET settings=$2,revision=revision+1,updated_at=now()
        WHERE user_id=$1 AND revision=$3 RETURNING revision`,
          [viewer, settings, revision],
        );
  if (!result.rowCount) {
    const stored = await readSettings(db, viewer);
    if (JSON.stringify(stored.settings) === JSON.stringify(settings)) return stored;
    throw new Error('discovery_revision_conflict');
  }
  await db.query('DELETE FROM feed.discovery_windows WHERE user_id=$1', [viewer]);
  return { settings, revision: result.rows[0].revision };
}

export async function registerImpression(db: Client, viewer: string, receipt: unknown) {
  if (
    typeof receipt !== 'string' ||
    !/^[\da-f]{8}-[\da-f]{4}-7[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(receipt)
  )
    throw new Error('invalid_impression');
  await db.query(
    `UPDATE feed.discovery_receipts SET visible_at=now()
    WHERE user_id=$1 AND id=$2 AND visible_at IS NULL AND issued_at > now() - interval '24 hours'`,
    [viewer, receipt],
  );
}

interface Page {
  limit: number;
  cursor: KeysetCursor | null;
}
interface Candidate {
  id: string;
  authorId: string;
  publishedAt: Date;
  boundaryTime: string;
  body: string;
  topic: string | null;
  regionCode: string | null;
  languageCode: string | null;
  authorHandle: string | null;
  format: string;
  level: number | null;
  visible: number;
  visibility: string;
  moderationState: string;
  publicLabel: string;
  feedItemDeleted: boolean;
  feedBlocked: boolean;
  feedMuted: boolean;
  feedFollowsAuthor: boolean;
}

// All pages, including a previous window's remaining rows, recheck current visibility.
const fields = `p.id,p.author_id AS "authorId",${FEED_AUTHOR_FIELDS},p.body,
    p.published_at AS "publishedAt", p.published_at::text AS "boundaryTime",
    p.visibility,p.moderation_state AS "moderationState", c.public_label AS "publicLabel",
    d.topic,d.region_code AS "regionCode",d.language_code AS "languageCode",
    false AS "feedItemDeleted",false AS "feedBlocked",false AS "feedMuted",
    EXISTS (SELECT 1 FROM social.follows f WHERE f.follower_id=$1 AND f.followed_id=p.author_id) AS "feedFollowsAuthor",
    (SELECT r.reaction_type FROM social.reactions r WHERE r.user_id=$1 AND r.post_id=p.id LIMIT 1) AS "viewerReaction",
    COALESCE((SELECT jsonb_object_agg(x.reaction_type,x.total) FROM
      (SELECT r.reaction_type,count(*)::int AS total FROM social.reactions r WHERE r.post_id=p.id
       AND r.reaction_type IN ('like','insightful','support') GROUP BY r.reaction_type) x),'{}') AS "reactionCounts"`;

const joins = `JOIN identity.users author ON author.id=p.author_id AND author.status='active'
  ${FEED_AUTHOR_JOINS}
  JOIN content.content_declarations c ON c.post_id=p.id
  LEFT JOIN feed.discovery_candidates d ON d.post_id=p.id`;
const allowed = `p.deleted_at IS NULL AND p.moderation_state='allowed' AND p.published_at IS NOT NULL
  AND c.public_label IN ('Human-authored','AI-assisted') AND c.review_required=false
  AND NOT EXISTS (SELECT 1 FROM social.blocks b WHERE (b.blocker_id=$1 AND b.blocked_id=p.author_id)
    OR (b.blocker_id=p.author_id AND b.blocked_id=$1))
  AND NOT EXISTS (SELECT 1 FROM social.mutes m WHERE m.muter_id=$1 AND m.muted_id=p.author_id)`;

/** A bounded recent topic digest. Two bylines do not establish factual agreement. */
export async function readDeveloping(db: Client, viewer: string | null, limit: number) {
  const rows = await db.query<Candidate>(
    `WITH recent AS (
    SELECT post_id FROM feed.discovery_search
    WHERE published_at > now()-interval '48 hours' ORDER BY published_at DESC,post_id DESC LIMIT 500
  ), eligible AS (
    SELECT p.id,p.author_id,p.published_at,
      lower(coalesce(nullif(trim(d.topic),''),substring(p.body from '#([[:alnum:]_]{3,64})'))) AS subject
    FROM recent JOIN content.posts p ON p.id=recent.post_id ${joins}
    WHERE ${allowed} AND p.visibility='public' AND c.public_label='Human-authored'
  ), topics AS (
    SELECT subject,(array_agg(id ORDER BY published_at DESC,id DESC))[1] AS post_id
    FROM eligible WHERE subject IS NOT NULL GROUP BY subject HAVING count(DISTINCT author_id)>=2
  )
  SELECT ${fields},topics.subject AS "developingTopic"
    FROM topics JOIN content.posts p ON p.id=topics.post_id ${joins}
    WHERE ${allowed} ORDER BY p.published_at DESC,p.id DESC LIMIT $2`,
    [viewer, limit],
  );
  return { items: rows.rows.map(({ boundaryTime, ...item }) => item), nextCursor: null };
}

export async function readFollowing(db: Client, viewer: string, page: Page, companies = false) {
  const result = await db.query<Candidate>(
    `SELECT ${fields} FROM content.posts p
    JOIN social.follows f ON f.follower_id=$1 AND f.followed_id=p.author_id
    ${joins} WHERE ${allowed} AND p.visibility IN ('public','followers')
    AND ${allowOffer('$1', companies)}
    AND ($2::timestamptz IS NULL OR (p.published_at,p.id)<($2::timestamptz,$3::uuid))
    ORDER BY p.published_at DESC,p.id DESC LIMIT $4`,
    [viewer, page.cursor?.timestamp, page.cursor?.id, page.limit + 1],
  );
  return chronological(result.rows, page.limit);
}

function chronological<T extends Candidate>(rows: T[], limit: number) {
  const tail = rows[limit - 1];
  return {
    items: rows.slice(0, limit).map(({ boundaryTime, ...item }) => item),
    nextCursor: rows.length > limit ? encodeCursor({ timestamp: tail.boundaryTime, id: tail.id }) : null,
  };
}

export async function searchDiscovery(db: Client, viewer: string | null, page: Page, text: string) {
  if (!text.trim() || text.length > 80) throw new Error('invalid_tag_search');
  const result = await db.query<Candidate>(
    `SELECT ${fields},s.format FROM feed.discovery_search s
    JOIN content.posts p ON p.id=s.post_id ${joins}
    WHERE ${allowed} AND p.visibility='public'
    AND ($2::timestamptz IS NULL OR (s.published_at,p.id)<($2::timestamptz,$3::uuid))
    AND (s.document @@ plainto_tsquery('simple',$5) OR lower(d.topic)=lower($5)
      OR (author_profile.user_id IS NOT NULL AND COALESCE(author_profile.public_visibility,true)
        AND COALESCE(author_profile.moderation_state,'allowed')='allowed'
        AND (lower(author_handle.handle)=lower(ltrim($5,'@')) OR lower(author.display_name)=lower($5))))
    ORDER BY s.published_at DESC,p.id DESC LIMIT $4`,
    [viewer, page.cursor?.timestamp, page.cursor?.id, page.limit + 1, text.trim()],
  );
  return chronological(result.rows, page.limit);
}

// Optional relation belongs to the existing monthly rewards proposal, not the legacy score.
export const confirmedLevelSQL = `SELECT level FROM trust.monthly_reward_snapshots snap
  WHERE snap.subject_user_id=p.author_id AND snap.mode='confirmed'
    AND snap.effective_month=date_trunc('month',now() AT TIME ZONE 'UTC')::date
    AND snap.rules_version=$6 AND COALESCE((to_jsonb(snap)->>'preparation_only')::boolean,false)=false
  ORDER BY snap.revision DESC LIMIT 1`;

export async function personalisedPage(db: Client, viewer: string, page: Page, id: () => string, rules?: string) {
  const { settings, revision } = await readSettings(db, viewer);
  const previous = page.cursor
    ? (
        await db.query(
          `SELECT remaining,boundary_id,boundary_time::text,more FROM feed.discovery_windows
       WHERE user_id=$1 AND id=$2 AND revision=$3 AND expires_at>now()`,
          [viewer, page.cursor.id, revision],
        )
      ).rows[0]
    : null;
  if (page.cursor && !previous) throw new Error('invalid_cursor');
  const pending: string[] = previous?.remaining ?? [];
  const fetchCount = previous?.more === false ? 0 : Math.max(0, 150 - pending.length);
  const query = `WITH batch AS (
    SELECT post_id FROM feed.discovery_search s WHERE ($2::timestamptz IS NULL OR
      (s.published_at,s.post_id)<($2::timestamptz,$3::uuid))
    ORDER BY s.published_at DESC,s.post_id DESC LIMIT $4
  ), ids AS (SELECT post_id FROM batch UNION SELECT unnest($5::uuid[]))
  SELECT s.published_at::text AS boundary,s.post_id AS key, item.*
  FROM ids JOIN feed.discovery_search s ON ids.post_id=s.post_id
  LEFT JOIN LATERAL (
    SELECT ${fields},s.format,
      (${rules ? confirmedLevelSQL : 'SELECT NULL::smallint'}) AS level,
      (SELECT count(*)::int FROM feed.discovery_receipts r WHERE r.author_id=p.author_id
        AND visible_at>now()-interval '24 hours') AS visible
    FROM content.posts p ${joins}
    WHERE p.id=s.post_id AND ${allowed} AND p.visibility='public'
  ) item ON true ORDER BY s.published_at DESC,s.post_id DESC`;
  const rows = (
    await db.query<Candidate & { boundary: string; key: string; boundaryTime: string }>(query, [
      viewer,
      previous?.boundary_time,
      previous?.boundary_id,
      fetchCount,
      pending,
      ...(rules ? [rules] : []),
    ])
  ).rows;
  const byId = new Map(rows.filter((r) => r.id).map((r) => [r.id, r]));
  const candidates = [...byId.values()].map((r) => ({
    id: r.id,
    authorId: r.authorId,
    level: r.level,
    visible: r.visible,
    format: r.format,
    language: r.languageCode,
    handle: r.authorHandle,
    region: r.regionCode,
    terms: [r.topic, r.body].join(' '),
  }));
  const stats = await db.query(`SELECT bucket,count(*)::int AS n FROM feed.discovery_receipts
    WHERE visible_at>now()-interval '24 hours' GROUP BY bucket`);
  const recent = [0, 0, 0, 0, 0];
  for (const r of stats.rows) recent[r.bucket - 1] = r.n;
  const ranked = rankDiscovery(candidates, settings, page.limit, recent);
  const receiptIds = new Map<string, string>();
  if (ranked.selected.length) {
    const records = ranked.selected.map(({ row, bucket }, i) => ({
      id: id(),
      post: row.id,
      author: row.authorId,
      bucket: bucket + 1,
      position: i + 1,
    }));
    const issued = await db.query(
      `INSERT INTO feed.discovery_receipts(id,user_id,post_id,author_id,bucket,position)
      SELECT x.id,$1,x.post,x.author,x.bucket,x.position FROM jsonb_to_recordset($2::jsonb)
        x(id uuid,post uuid,author uuid,bucket int,position int) ORDER BY x.post
      ON CONFLICT(user_id,post_id) DO UPDATE SET id=CASE WHEN feed.discovery_receipts.issued_at<now()-interval '24 hours'
        THEN excluded.id ELSE feed.discovery_receipts.id END,
        issued_at=CASE WHEN feed.discovery_receipts.issued_at<now()-interval '24 hours' THEN now() ELSE feed.discovery_receipts.issued_at END,
        visible_at=CASE WHEN feed.discovery_receipts.issued_at<now()-interval '24 hours' THEN NULL ELSE feed.discovery_receipts.visible_at END,
        bucket=CASE WHEN feed.discovery_receipts.issued_at<now()-interval '24 hours'
           THEN excluded.bucket ELSE feed.discovery_receipts.bucket END,
        position=CASE WHEN feed.discovery_receipts.issued_at<now()-interval '24 hours'
           THEN excluded.position ELSE feed.discovery_receipts.position END
      RETURNING id,post_id`,
      [viewer, JSON.stringify(records)],
    );
    for (const r of issued.rows) receiptIds.set(r.post_id, r.id);
  }
  const items = ranked.selected.map(({ row, match }) => {
    const { level, visible, key, boundary, boundaryTime, ...post } = byId.get(row.id)!;
    return { ...post, matchedInterest: match, impressionReceipt: receiptIds.get(row.id) };
  });
  const extra = rows.filter((r) => !pending.includes(r.key));
  const tail = extra.at(-1);
  const more = fetchCount > 0 && extra.length === fetchCount;
  const remaining = ranked.pending.map((p) => p.row.id);
  let nextCursor: string | null = null;
  if (more || remaining.length) {
    const windowId = id();
    const time = tail?.boundary ?? previous.boundary_time;
    await db.query(
      `INSERT INTO feed.discovery_windows(id,user_id,revision,remaining,boundary_id,boundary_time,more)
      VALUES($1,$2,$3,$4,$5,$6,$7)`,
      [windowId, viewer, revision, remaining, tail?.key ?? previous.boundary_id, time, more],
    );
    nextCursor = encodeCursor({ id: windowId, timestamp: new Date(time).toISOString() });
  }
  return { items, nextCursor };
}
