import assert from 'node:assert/strict';
import test from 'node:test';
import { deletesMatchReviewedGroup } from '../ci/new-core-service-hyperdrive-permissions.mjs';

test('distinguishes a reviewed operational deletion from unrelated effective rights', () => {
  const grant = {category:'reviewed grant',kind:'table',object:'system.consumer_inbox',privilege:'DELETE',actual:true};
  const allowed = {...grant,category:'deletion inventory',expected:false};
  const denied = {...allowed,object:'privacy.legal_holds',expected:null,actual:false};
  assert.equal(deletesMatchReviewedGroup([grant,allowed,denied]),true);
  for (const rows of [[grant,denied],[grant,allowed,{...denied,actual:true}],
    [grant,allowed,denied,denied],[grant,allowed,{...denied,actual:null}],[grant,{...allowed,actual:false}],[]]) {
    assert.equal(deletesMatchReviewedGroup(rows),false);
  }
});
