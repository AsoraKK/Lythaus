import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertEnrollmentAccess,
  assertEnrollmentRouting,
  verifyIsolatedEnrollmentBoundary,
} from '../ci/isolated-enrollment-boundary.mjs';

function isolatedRouting() {
  const hostname = 'admin-new-core-test.lythaus.co';
  return {
    route: {id:'dab9759ef67e45b7bafa07e25817f7f2', pattern:hostname + '/*', script:'lythaus-admin-api-new-core-test'},
    dns: [{id:'f934c861412f949f274856fd0282e328', name:hostname, type:'A', content:'192.0.2.1', proxied:true}],
    subdomain: {enabled:false, previews_enabled:false},
    deployments: {deployments:[{
      id:'9a2ebdb2-33e2-4c8c-8315-010140aeb6c0',
      versions:[{version_id:'260d15e3-dd61-47db-bbf4-5dd3839141a5', percentage:100}],
    }]},
  };
}

test('the recorded route accepts only the verified deployment at full traffic', () => {
  const routing = isolatedRouting();
  assert.doesNotThrow(() => assertEnrollmentRouting(routing));
  assert.doesNotThrow(() => assertEnrollmentRouting({...routing, deployments:routing.deployments.deployments}));
});

test('rejects route, DNS, exposure and deployment drift independently', () => {
  const changes = [
    ['route_changed', fixture => { fixture.route.id = 'different-route'; }],
    ['route_changed', fixture => { fixture.route.pattern = 'panel.example.invalid/*'; }],
    ['route_changed', fixture => { fixture.route.script = 'other-worker'; }],
    ['dns_changed', fixture => { fixture.dns.push({...fixture.dns[0]}); }],
    ['dns_changed', fixture => { fixture.dns[0].id = 'different-record'; }],
    ['dns_changed', fixture => { fixture.dns[0].content = '192.0.2.2'; }],
    ['dns_changed', fixture => { fixture.dns[0].proxied = false; }],
    ['worker_exposed', fixture => { fixture.subdomain.enabled = true; }],
    ['worker_exposed', fixture => { delete fixture.subdomain.previews_enabled; }],
    ['deployment_changed', fixture => { fixture.deployments.deployments[0].id = 'different-deployment'; }],
    ['deployment_changed', fixture => { fixture.deployments.deployments[0].versions[0].version_id = 'another-version'; }],
    ['deployment_changed', fixture => { fixture.deployments.deployments[0].versions[0].percentage = 90; }],
    ['deployment_changed', fixture => { fixture.deployments.deployments[0].versions.push({version_id:'another-version', percentage:0}); }],
    ['deployment_changed', fixture => { fixture.deployments.deployments.unshift({id:'latest', versions:[]}); }],
  ];
  for (const [reason, change] of changes) {
    const fixture = isolatedRouting();
    change(fixture);
    assert.throws(() => assertEnrollmentRouting(fixture), {message:'isolated_enrollment_' + reason});
  }
});

test('provider allow-list drift cannot be substituted with a new self-consistent application', () => {
  for (const allowed_idps of [undefined, [], ['fixture-provider-one', 'fixture-provider-two']]) {
    assert.throws(() => assertEnrollmentAccess({
      app:{allowed_idps}, policies:[], issuer:'https://issuer.example.invalid',
      expectedOwner:'owner@example.invalid',
    }), {message:'isolated_enrollment_access_providers_changed'});
  }
});

test('an Access policy cannot supply its own expected owner when the protected input is missing', () => {
  for (const expectedOwner of [undefined, '', ' ']) {
    assert.throws(() => assertEnrollmentAccess({expectedOwner}), {message:'isolated_enrollment_expected_owner_missing'});
  }
});

test('each owner confirmation is strictly required before reading credentials or contacting a provider', async () => {
  const approved = {privateCredentialConfirmed:true, existingPlanConfirmedByOwner:true, ownerSelectorConfirmed:true};
  for (const name of Object.keys(approved)) {
    for (const unconfirmed of [undefined, false, 'true']) {
      let credentialReads = 0;
      let requests = 0;
      const env = new Proxy({}, {get() { credentialReads++; throw new Error('unexpected protected input read'); }});
      const fetchImpl = () => { requests++; throw new Error('unexpected provider call'); };
      await assert.rejects(verifyIsolatedEnrollmentBoundary({...approved, [name]:unconfirmed, env, fetchImpl}),
        {message:'isolated_enrollment_owner_review_required'});
      assert.equal(credentialReads, 0);
      assert.equal(requests, 0);
    }
  }
});
