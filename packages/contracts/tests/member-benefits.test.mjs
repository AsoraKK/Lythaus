import {test} from 'node:test';
import assert from 'node:assert/strict';
import {projectMembershipBilling,selectionAvailability,totalVerifiedSavings,estimateSavingMinor}
  from '../src/member-benefits.ts';

const receipt={memberId:'A',subscriptionId:'plan-1',sequence:1,checked:true,state:'paid',tier:'black',
  receiptId:'R1',periodEndMs:2000,currency:'GBP',amountMinor:500};
test('billing projection isolates funds from live entitlements and handles renewal, cancellation and refund',()=>{
  const project=(...events)=>projectMembershipBilling('A','plan-1',1000,events);
  assert.equal(project().status,'unavailable');
  assert.deepEqual(project(receipt,receipt),{status:'paid',projectedTier:'black',checkoutEnabled:false,applied:false});
  assert.equal(project({...receipt,state:'cancel_at_expiry'}).projectedTier,'black');
  assert.equal(project({...receipt,periodEndMs:999}).projectedTier,null);
  for(const state of ['pending','expired','refunded']){
    assert.equal(project({...receipt,receiptId:'R2',sequence:2,state},receipt).projectedTier,null);
  }
  for(const change of [{memberId:'B'},{subscriptionId:'different'},{checked:false},{amountMinor:-1},{tier:'admin'}]){
    assert.throws(()=>project({...receipt,...change}));
  }
  assert.throws(()=>project(receipt,{...receipt,state:'refunded'}));
  assert.throws(()=>project(receipt,{...receipt,receiptId:'another'}));
});

test('verified savings never mix currencies, count duplicate receipts, or infer a saving from a quoted discount',()=>{
  const one={id:'A',savingMinor:250,currency:'EUR'};
  assert.equal(estimateSavingMinor(2000,2000),400);
  assert.equal(estimateSavingMinor(2000,5000),1000);
  assert.deepEqual(totalVerifiedSavings([]),[]);
  assert.deepEqual(totalVerifiedSavings([one,{...one,id:'B'},{...one,id:'C',currency:'GBP'}]),
    [{currency:'EUR',savingMinor:500},{currency:'GBP',savingMinor:250}]);
  assert.throws(()=>totalVerifiedSavings([one,one]));
  assert.throws(()=>estimateSavingMinor(30,11000));
});

test('confirmed maximum, tier, dormant offers and one slot per family drive selection controls',()=>{
  const options={tier:'free',maximum:3,level:3,variant:'v',family:'f',selections:[]};
  const check=patch=>selectionAvailability({...options,...patch});
  assert.equal(check({}),'selectable');
  assert.equal(check({level:4}),'locked');
  assert.equal(check({tier:'black'}),'included');
  assert.equal(check({tier:'black',maximum:2}),'locked');
  const selection={variantId:'v',familyId:'f',slot:3,state:'eligible'};
  assert.equal(check({selections:[selection]}),'selected');
  assert.equal(check({selections:[{...selection,state:'dormant'}]}),'dormant');
  assert.equal(check({variant:'next',family:'different',level:2,selections:[selection]}),'change_pending');
  assert.equal(check({tier:'premium',variant:'next',level:2,selections:[selection]}),'change_pending');
  assert.equal(check({tier:'premium',variant:'next',family:'different',level:2,selections:[selection]}),'selectable');
});
