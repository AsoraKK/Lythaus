import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import pg from 'pg';
import {capacityLogins, poolLimits as commitments, originSessions} from '../ci/new-core-physical-capacity-budget.mjs';
import { runPhysicalAdmission } from '../ci/new-core-physical-load-admission.mjs';
import { assessPhysicalCapacity,capacityConnectorIds } from '../ci/new-core-physical-capacity-assessment.mjs';
import transition from '../../infrastructure/cloudflare/production-database-transition.json' with {type:'json'};
import { holdLoadSession, openOrdinaryResponder, readCapacityPrimary } from '../ci/new-core-physical-load-session.mjs';

const bin = process.env.ERASURE_PG_BIN;
assert.ok(bin, 'ERASURE_PG_BIN must name the local PostgreSQL 17 binary directory');
const marker = 'disposable-cutover-capacity';
const pin = {managedRoleId:'c00000000001'};

async function freePort() {
  const server = createServer();
  await new Promise((done, fail) => server.once('error', fail).listen(0, '127.0.0.1', done));
  const port = server.address().port;
  await new Promise(done => server.close(done));
  return port;
}

async function trial(maximum) {
  const directory = mkdtempSync(join(tmpdir(), 'lythaus-connection-capacity-'));
  const data = join(directory, 'data');
  const passwordFile = join(directory, 'init-password');
  const password = randomBytes(32).toString('hex');
  const binRun = (name, args) => execFileSync(join(bin, name), args, { stdio: 'ignore', windowsHide: true });
  const config = { host: '127.0.0.1', database: 'postgres', password, port: await freePort(), ssl: false,
    connectionTimeoutMillis: 5000, statement_timeout: 5000 };
  const clients = [];
  async function connect(role) {
    const client = new pg.Client({ ...config, user: role, application_name: 'fixture_' + role });
    try {
      await client.connect();
    } catch (error) {
      await client.end().catch(() => {});
      throw error;
    }
    clients.push(client);
    return client;
  }
  const rejected = [];
  async function admit(role) {
    try { return await connect(role); }
    catch (error) {
      assert.equal(error.code, '53300', 'only an ordinary-slot capacity rejection is expected');
      rejected.push(role);
      return null;
    }
  }
  let receipt;
  try {
    const full=maximum===46;
    const cluster=full?marker+'-xwkb9quljkzd':marker;
    if (full) {
      execFileSync(process.env.RECOVERY_TEST_OPENSSL || 'openssl',['req','-new','-x509','-nodes','-newkey','rsa:2048','-days','1',
        '-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1','-keyout','key.pem','-out','cert.pem'],
        {cwd:directory,stdio:'ignore',windowsHide:true});
      chmodSync(join(directory,'key.pem'),0o600);
      config.ssl={ca:readFileSync(join(directory,'cert.pem')),rejectUnauthorized:true};
    }
    writeFileSync(passwordFile, password + '\n', {mode: 0o600, flag: 'wx'});
    try {
      binRun('initdb', ['-D', data, '-U', 'postgres', '--pwfile=' + passwordFile, '--encoding=UTF8',
        '--locale=C', '--auth=scram-sha-256', '--no-sync']);
    } finally { unlinkSync(passwordFile); }
    binRun('pg_ctl', ['-D', data, '-l', join(directory, 'server.log'), '-o', [
      '-h 127.0.0.1', '-p ' + config.port, '-c cluster_name=' + cluster,
      ...(process.platform==='win32'?[]:['-k '+directory]),
      ...(full?['-c ssl=on -c ssl_cert_file=../cert.pem -c ssl_key_file=../key.pem']:[]),
      '-c max_connections=' + maximum, '-c superuser_reserved_connections=3', '-c reserved_connections=0',
      '-c log_min_error_statement=panic', '-c log_statement=none', '-c log_min_messages=panic',
      '-c shared_buffers=67MB', '-c work_mem=2MB'
    ].join(' '), '-w', 'start']);
    const root = await connect('postgres');
    const identity = (await root.query(`SELECT current_setting('cluster_name') AS cluster,
      current_setting('server_version_num')::int / 10000 AS major, current_setting('max_connections')::int AS max,
      current_setting('superuser_reserved_connections')::int AS reserved, current_setting('reserved_connections')::int AS other`)).rows[0];
    assert.deepEqual(identity, { cluster, major: 17, max: maximum, reserved: 3, other: 0 });
    const loadRoles=capacityLogins(pin);
    const roles = ['observer', 'other_client', 'emergency', ...Object.keys(commitments),...(full?Object.values(loadRoles):[])];
    for (const role of roles) await root.query('CREATE ROLE ' + role + " LOGIN PASSWORD '" + password + "'");
    await root.query('GRANT pg_read_all_stats TO observer');
    await root.end();
    clients.splice(clients.indexOf(root), 1);
    const observer = await connect('observer');
    for (let i = 0; i < 4; i++) await connect('other_client');
    const source = Object.entries(commitments).flatMap(([role, size]) => Array(size).fill(role));
    // Measure the steady-state ceiling independently of concurrent startup
    // rejection. The full TLS admission below still launches every origin at once.
    const accepted = [];
    for (const role of source) {
      const client=await admit(role);
      if (client) accepted.push(client);
    }
    assert.equal(accepted.length, Math.min(originSessions, maximum - 3 - 5));
    const workloadFailures = rejected.length;
    const work = Promise.all(accepted.map(client => client.query('SELECT pg_sleep(3)')));
    const countActive = async () => (await observer.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE usename=ANY($1) AND state='active' AND pid<>pg_backend_pid()", [Object.keys(commitments)])).rows[0].n;
    const emergency = [];
    let active = 0;
    try {
      for (let count = 0; count < 15 && active < accepted.length; count++) {
        await new Promise(resolve => setTimeout(resolve, 30));
        active = await countActive();
      }
      assert.equal(active, accepted.length);
      for (let i = 0; i < 3; i++) {
        const session = await admit('emergency');
        if (session) {
          assert.equal((await session.query('SELECT current_user, (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) AS privileged')).rows[0].privileged, false);
          emergency.push(session);
        }
      }
      assert.equal(emergency.length, Math.min(3, maximum - 3 - 5 - accepted.length));
      assert.equal(await admit('emergency'), null);
      assert.equal(await countActive(), active);
    } finally { await work; }
    receipt = { maximum, ordinary: maximum - 3, baselineIncludingObserver: 5, simultaneousRequested: source.length,
      admitted: accepted.length, simultaneouslyActive: active, workloadCapacityErrors: workloadFailures,
      ordinaryEmergencyRequests: 3, ordinaryEmergencyAdmitted: emergency.length, ordinaryOverflowDenied: true,
      originEstablishment:'sequential',workloadObservation:'simultaneously_active' };
    if (full) {
      for (const c of [...accepted,...emergency]) {await c.end();clients.splice(clients.indexOf(c),1);}
      const client=user=>new pg.Client({...config,user});
      const observedLogins=new Map();
      const destination={...transition.destination,
        authAcceptanceCoordinator:{...pin,connectorId:'6'.repeat(32)},
        connectors:{...transition.destination.connectors,lythaus_admin:'03fc521e96be4ec8a614745a48d09b0d',
          lythaus_runtime:'3'.repeat(32),lythaus_jobs:'4'.repeat(32),lythaus_privacy:'5'.repeat(32)}};
      const simulatedConnectors=capacityConnectorIds(destination);
      const result=await runPhysicalAdmission({
        destination,
        sleep:ms=>new Promise(ok=>setTimeout(ok,ms)),
        launch:async(role,signal)=>({completion:holdLoadSession(client(loadRoles[role]),role,signal,pin).then(login=>{
          assert.equal(login.sessionUser,loadRoles[role]);
          assert.equal(login.effectiveUser,login.sessionUser);
          observedLogins.set(role,login);
          return login;
        })}),
        launchResponder:signal=>openOrdinaryResponder(client('emergency'),signal),
        observe:async(_signal,pids=[])=>{
          const sample=await readCapacityPrimary(observer,pids,pin);
          return {...sample,poolObserved:true,waiters:0,errors:0,
            pools:Object.values(simulatedConnectors).map(connectorId=>({connectorId,at:sample.at,waiters:0,errors:0}))};
        },
      });
      assert.equal(result.status,'ORIGIN_AND_RESPONDER_OVERLAP_OBSERVED');
      assert.equal((await readCapacityPrimary(observer,result.responderPids,pin)).ordinaryUsed,5);
      const paths=Object.entries(commitments).map(([role,limit])=>{
        const {sessionUser,effectiveUser}=observedLogins.get(role);
        const connectorId=simulatedConnectors[role];
        return {role,limit,connectorId,sessionUser,effectiveUser,originUser:loadRoles[role]+'.'+destination.branchId,
          targetVerified:true,roleVerified:true,tlsVerified:true,cacheDisabled:true};
      });
      const evidence={...result,paths,databaseId:destination.databaseId,branchId:destination.branchId,
        maxConnections:identity.max,superReserved:identity.reserved,reserved:identity.other,baselineOrdinary:result.samples[0].ordinaryUsed,
        ordinaryRespondersAdmitted:result.responders,responderSessionsIndependent:true,workloadFailures:0,responderFailures:0,
        simultaneous:result.samples.find(sample=>sample.responderPids.length===3).activeByRole,
        restartVerified:true,monitoringVerified:true};
      assert.equal(assessPhysicalCapacity(evidence,destination).responseSlots,3);
      receipt.sqlIdentitiesVerified=observedLogins.size;
      receipt.providerPathEvidence='SIMULATED_FOR_DISPOSABLE_POSTGRES_ONLY';
      receipt.responderOverlapVerifiedByPrimary=true;
      receipt.concurrentOriginAdmission=result.connections;
      receipt.poolWaiterEvidence='SIMULATED_FOR_DISPOSABLE_POSTGRES_ONLY';
    }
  } finally {
    await Promise.allSettled(clients.map(client => client.end()));
    if (existsSync(join(data, 'postmaster.pid'))) binRun('pg_ctl', ['-D', data, '-m', 'fast', '-w', 'stop']);
    assert.equal(dirname(directory), resolve(tmpdir()));
    assert.match(basename(directory), /^lythaus-connection-capacity-[A-Za-z0-9]+$/);
    rmSync(directory, { recursive: true, maxRetries: 8, retryDelay: 200 });
    assert.equal(existsSync(directory), false);
  }
  return { ...receipt, disposableClusterRemoved: true };
}

for (const maximum of [25, 41, 45, 46]) console.log(JSON.stringify(await trial(maximum)));
