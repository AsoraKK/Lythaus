import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { collectDecision, readArtifactMember, verifyCheckpoints } from '../ci/one-cutover-recovery-inputs.mjs';
import { oneCutoverRehearsalBytes } from '../ci/one-cutover-recovery-policy.mjs';
import { context, environmentId, fixture, hash, independent, owner, repository, time } from './fixtures/one-cutover-recovery.mjs';

const repoId = 1010752912;
const prNumber = 702;
const rehearsalPath = '.github/workflows/new-core-real-data-recovery.yml';
const releasePath = '.github/workflows/production-release.yml';
const memberName = 'recovery-evidence.json';

function archive(entries) {
  const program = [
    'import base64, io, json, sys, zipfile',
    'output = io.BytesIO()',
    'with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as archive:',
    '    for name, data in json.load(sys.stdin):',
    '        archive.writestr(name, base64.b64decode(data))',
    'sys.stdout.buffer.write(output.getvalue())',
  ].join('\n');
  const input = JSON.stringify(entries.map(([name, data]) => [name, Buffer.from(data).toString('base64')]));
  return execFileSync('python3', ['-I', '-c', program], { input, stdio:['pipe', 'pipe', 'ignore'] });
}

const evidence = oneCutoverRehearsalBytes(JSON.parse(fixture().packet));
const zip = archive([[memberName, evidence]]);

function githubFixture() {
  const f = fixture(p => { p.rehearsal.artifactSha256 = hash(zip); });
  const p = JSON.parse(f.packet);
  const env = {
    GITHUB_ACTIONS:'true', GITHUB_REPOSITORY:repository, GITHUB_REPOSITORY_ID:String(repoId),
    GITHUB_EVENT_NAME:'workflow_dispatch', GITHUB_REF:'refs/heads/main', GITHUB_REF_PROTECTED:'true',
    GITHUB_WORKFLOW_REF:context.workflowRef, GITHUB_WORKFLOW_SHA:p.releaseSha, GITHUB_SHA:p.releaseSha,
    GITHUB_ACTOR:'fixture-owner', GITHUB_ACTOR_ID:String(owner), GITHUB_TRIGGERING_ACTOR:'fixture-owner',
    GITHUB_RUN_NUMBER:'134', GITHUB_RUN_ATTEMPT:'1', GITHUB_RUN_ID:p.runId, RELEASE_SHA:p.releaseSha,
    CUTOVER_MODE:'force_auth_critical', CUTOVER_RELEASE_PR:String(prNumber),
  };
  const baseRun = { repository:{id:repoId}, head_repository:{id:repoId}, event:'workflow_dispatch',
    head_branch:'main', run_attempt:1, actor:{id:owner} };
  const active = { ...structuredClone(baseRun), id:Number(p.runId), workflow_id:340239562, run_number:134,
    head_sha:p.releaseSha, path:releasePath, status:'in_progress', created_at:time('08:25') };
  const prior = { ...structuredClone(baseRun), id:Number(p.rehearsal.runId), head_sha:p.rehearsal.controlSha,
    path:rehearsalPath, status:'completed', conclusion:'success', created_at:time('07:45'),
    run_started_at:time('07:46'), updated_at:time('08:15') };
  const artifact = { id:Number(p.rehearsal.artifactId), name:'new-core-real-data-recovery', expired:false,
    digest:'sha256:' + hash(zip), workflow_run:{id:prior.id, head_sha:prior.head_sha} };
  const history = [{ state:'approved', user:{id:owner}, environments:[{id:environmentId, name:'production'}] }];
  const pr = { number:prNumber, merged:true, merge_commit_sha:p.releaseSha, base:{ref:'main', repo:{id:repoId}} };
  const ref = { object:{sha:p.releaseSha} };
  const lineage = { status:'ahead', merge_base_commit:{sha:prior.head_sha} };
  function comment(id, authorId, text, at, association) {
    return { id, user:{id:authorId, type:'User'}, body:text, created_at:at, updated_at:at,
      issue_url:'https://api.github.com/repos/' + repository + '/issues/' + prNumber, author_association:association };
  }
  const approvals = f.approvals.map(a => comment(a.id, a.ownerId, a.comment, a.approvedAt, 'OWNER'));
  const review = f.evidenceReview;
  const reviewer = comment(review.id, review.reviewerId, review.comment, review.reviewedAt, 'COLLABORATOR');
  const pages = [[...approvals, reviewer]];
  const responses = new Map([
    ['/actions/runs/' + active.id, active], ['/git/ref/heads/main', ref], ['/pulls/' + pr.number, pr],
    ['/actions/runs/' + active.id + '/approvals', history], ['/actions/runs/' + prior.id, prior],
    ['/actions/artifacts/' + artifact.id, artifact], ['/compare/' + prior.head_sha + '...' + active.head_sha, lineage],
  ]);
  const pagePrefix = '/issues/' + pr.number + '/comments?per_page=100&page=';
  const options = {
    async read(path) {
      if (path.startsWith(pagePrefix)) return pages[Number(path.slice(pagePrefix.length)) - 1] ?? [];
      assert.ok(responses.has(path), 'unexpected GitHub API read ' + path);
      return responses.get(path);
    },
    async download(request) {
      assert.deepEqual(request, {artifactId:p.rehearsal.artifactId, runId:p.rehearsal.runId});
      return zip;
    },
    async transition(sha) {
      assert.equal(sha, p.releaseSha);
      return context.transitionSha256;
    },
    checkpoints:async () => true,
    packetBytes:f.packet, now:f.now,
  };
  return { env, assessment:f.nativeAssessment, options, active, prior, ref, pr, history, artifact, lineage,
    pages, reviewer, risk:approvals[0], cutover:approvals[1] };
}

const decide = state => collectDecision(state.env, state.assessment, state.options);

test('a paginated, owner-approved release and reviewed GitHub archive produce a run-specific decision', async () => {
  const s = githubFixture();
  const firstPage = Array.from({length:99}, () => ({body:'unrelated release discussion'}));
  s.pages.splice(0, 1, [...firstPage, s.risk], [s.cutover, s.reviewer]);
  assert.deepEqual(await decide(s), {
    ok:true, status:'ONE_CUTOVER_RISK_ACCEPTED', blockers:[],
    independentRecoveryStatus:'UNVERIFIED', unresolvedGates:[independent],
  });
});

test('rejects a different Actions environment, release ref, workflow or release approval', async () => {
  const invalid = [
    ['unprotected ref', s => { s.env.GITHUB_REF_PROTECTED = 'false'; }],
    ['fork repository', s => { s.env.GITHUB_REPOSITORY_ID = '1'; }],
    ['wrong workflow SHA', s => { s.env.GITHUB_WORKFLOW_SHA = 'c'.repeat(40); }],
    ['next invocation', s => { s.env.GITHUB_RUN_NUMBER = '135'; }],
    ['retry', s => { s.active.run_attempt = 2; }],
    ['other workflow', s => { s.active.workflow_id++; }],
    ['head fork', s => { s.active.head_repository.id++; }],
    ['moved main', s => { s.ref.object.sha = '9'.repeat(40); }],
    ['wrong PR base', s => { s.pr.base.ref = 'other'; }],
    ['unmerged release PR', s => { s.pr.merged = false; }],
    ['mismatched approved SHA', s => { s.pr.merge_commit_sha = 'b'.repeat(40); }],
    ['different environment', s => { s.history[0].environments[0].id++; }],
    ['approver is not owner', s => { s.history[0].user.id++; }],
    ['rejected protected review', s => { s.history.push({...s.history[0], state:'rejected'}); }],
    ['different release operation', s => { s.env.CUTOVER_MODE = 'preflight'; }],
    ['subject rebind operation', s => { s.env.REQUIRE_ADMIN_REBIND_BACKUP_CAPABILITY = 'true'; }],
  ];
  for (const [label, change] of invalid) {
    const s = githubFixture();
    change(s);
    await assert.rejects(decide(s), /one_cutover_/, label);
  }
});

test('requires successful real rehearsal, exact artifact origin, current backup checkpoints and downloaded digests', async () => {
  const invalid = [
    ['synthetic workflow', s => { s.prior.path = '.github/workflows/r2-synthetic.yml'; }],
    ['foreign operator', s => { s.prior.actor.id++; }],
    ['restore before rehearsal started', s => { s.prior.run_started_at = time('08:06'); }],
    ['restore after completion', s => { s.prior.updated_at = time('08:07'); }],
    ['rehearsal used a fork', s => { s.prior.head_repository.id++; }],
    ['failed producer', s => { s.prior.conclusion = 'failure'; }],
    ['retried producer', s => { s.prior.run_attempt = 2; }],
    ['unrelated source lineage', s => { s.lineage.status = 'diverged'; }],
    ['different merge base', s => { s.lineage.merge_base_commit.sha = 'b'.repeat(40); }],
    ['artifact expired', s => { s.artifact.expired = true; }],
    ['artifact from other run', s => { s.artifact.workflow_run.id++; }],
    ['artifact from other head', s => { s.artifact.workflow_run.head_sha = 'b'.repeat(40); }],
    ['artifact renamed', s => { s.artifact.name = 'synthetic'; }],
    ['artifact metadata digest', s => { s.artifact.digest = 'sha256:' + hash('other zip'); }],
    ['downloaded zip digest', s => { s.options.download = async () => Buffer.from('different bytes'); }],
    ['receipt digest', s => { s.options.member = () => Buffer.concat([evidence, Buffer.from('\n')]); }],
    ['provider checkpoint unavailable', s => { s.options.checkpoints = async () => false; }],
  ];
  for (const [label, change] of invalid) {
    const s = githubFixture();
    change(s);
    await assert.rejects(decide(s), /one_cutover_/, label);
  }
  const s = githubFixture();
  s.options.transition = async () => hash('unqualified transition');
  assert.equal((await decide(s)).status, 'NO_GO');
});

test('comments must be unique, unedited, independent and bound to this merged release PR', async () => {
  const invalid = [
    ['wrong issue', s => { s.risk.issue_url += '9'; }],
    ['wrong owner', s => { s.cutover.user.id++; }],
    ['bot account', s => { s.cutover.user.type = 'Bot'; }],
    ['untrusted reviewer', s => { s.reviewer.author_association = 'NONE'; }],
    ['edited comment', s => { s.reviewer.updated_at = time('08:53'); }],
    ['missing risk acceptance', s => { s.pages[0].shift(); }],
    ['wrong packet', s => { s.risk.body += ' modified'; }],
    ['duplicate on second page', s => {
      s.pages[0].push(...Array.from({length:97}, () => ({body:'unrelated comment'})));
      s.pages.push([{...s.cutover, id:s.cutover.id + 900}]);
    }],
    ['unbounded comment listing', s => {
      s.pages.splice(0, 1, ...Array.from({length:10}, () => Array.from({length:100}, () => ({body:'other comment'}))));
    }],
    ['review before rehearsal completed', s => { s.reviewer.created_at = s.reviewer.updated_at = time('08:10'); }],
    ['review predates active release run', s => { s.active.created_at = time('08:55'); }],
  ];
  for (const [label, change] of invalid) {
    const s = githubFixture();
    change(s);
    await assert.rejects(decide(s), /one_cutover_/, label);
  }
  const s = githubFixture();
  s.cutover.created_at = s.cutover.updated_at = time('09:04');
  assert.equal((await decide(s)).status, 'NO_GO');
  const expired = githubFixture();
  expired.options.now = Date.parse(time('11:00'));
  assert.equal((await decide(expired)).status, 'NO_GO');
});

test('the archived evidence must contain one bounded file at the expected path', () => {
  assert.deepEqual(readArtifactMember(zip), evidence);
  for (const entries of [
    [], [[memberName, '']], [['unreviewed.json', '{}']], [['nested/' + memberName, '{}']],
    [[memberName, '{}'], [memberName, '{}']], [[memberName, '{}'], ['extra', 'x']],
    [[memberName, Buffer.alloc(65537)]],
  ]) {
    assert.throws(() => readArtifactMember(archive(entries)));
  }
  assert.throws(() => readArtifactMember(Buffer.from('invalid archive')));
});

test('both protected native checkpoints must resolve on the exact branch and agree with the rehearsal', async () => {
  const f = fixture();
  const { restores } = JSON.parse(f.packet);
  const prefix = 'https://api.planetscale.com/v1/organizations/lythaus/databases/';
  const syntheticAuth = {PLANETSCALE_API_TOKEN:'fixture-id:fixture-value'};
  async function verify(change = () => {}) {
    const resources = new Map();
    for (const receipt of Object.values(restores)) {
      const {database, databaseId, branchId} = receipt.target;
      const branch = {id:branchId, name:'main', production:true, ready:true, state:'ready', deletion_protected:true, deleted_at:null};
      const db = {id:databaseId, name:database, kind:'postgresql'};
      const backup = {id:receipt.nativeBackupId, state:'success', protected:true, deleted_at:null,
        database_branch:{id:branchId, name:'main', deleted_at:null}, completed_at:receipt.nativeBackupCompletedAt,
        expires_at:receipt.nativeBackupExpiresAt};
      change({db, branch, backup}, receipt.target);
      resources.set(prefix + database, db);
      resources.set(prefix + database + '/branches/main', branch);
      resources.set(prefix + database + '/branches/main/backups/' + receipt.nativeBackupId, backup);
    }
    const visited = new Set();
    async function provider(url, request) {
      assert.equal(request.method, 'GET');
      assert.equal(request.redirect, 'error');
      assert.equal(request.headers.Authorization, syntheticAuth.PLANETSCALE_API_TOKEN);
      assert.ok(resources.has(url));
      visited.add(url);
      return {ok:true, json:async () => resources.get(url)};
    }
    const result = await verifyCheckpoints(syntheticAuth, restores, provider, f.now);
    assert.deepEqual(visited, new Set(resources.keys()));
    return result;
  }
  assert.equal(await verify(), true);
  for (const target of Object.values(restores)) {
    for (const change of [
      r => { r.db.id += 'x'; }, r => { r.branch.deletion_protected = false; }, r => { r.branch.id += 'x'; },
      r => { r.backup.id += 'x'; }, r => { r.backup.database_branch.id += 'x'; },
      r => { r.backup.protected = false; }, r => { r.backup.state = 'pending'; },
      r => { r.backup.expires_at = time('09:59'); }, r => { r.backup.completed_at = time('06:11'); },
    ]) {
      assert.equal(await verify((row, scope) => {
        if (scope.databaseId === target.target.databaseId) change(row);
      }), false);
    }
  }
  await assert.rejects(verifyCheckpoints(syntheticAuth, restores, async () => ({ok:false}), f.now), /checkpoint_provider_read/);
});
