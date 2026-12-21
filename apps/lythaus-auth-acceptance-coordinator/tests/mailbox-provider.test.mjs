import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyMailboxMx, mailboxDomain, observeMailboxProviders, observeOwnerMailboxProviders, MailboxObservationError } from '../src/mailbox-provider.ts';
const dns=(...hosts)=>({Status:0,Answer:hosts.map(host=>({type:15,data:`10 ${host}.`}))});
test('only restricted owner checks admit exact Zoho MX paired with Google',async()=>{
  const original=globalThis.fetch;
  const a='first@one.invalid',b='second@two.invalid';
  let primary,secondary=dns('gmail-smtp-in.l.google.com');
  try {
    globalThis.fetch=async url=>Response.json(url.includes('one.invalid')?primary:secondary);
    for(const name of ['mx','smtpin']){
      primary=dns(...['','2','3'].map(n=>name+n+'.zoho.com'));
      assert.throws(()=>classifyMailboxMx(primary),/provider_unknown/);
      await assert.rejects(observeMailboxProviders(a,b),/provider_unknown/);
      for(const [l,r,x,y] of [[a,b,'zoho','google'],[b,a,'google','zoho']]){
        const result=await observeOwnerMailboxProviders(l,r);
        assert.deepEqual([result.initial,result.resend],[x,y]);
      }
    }
    for(const bad of ['mx4.zoho.com','fake.mx.zoho.com','mx.zoho.com.invalid','mxzoho.com','smtp.google.com']){
      primary=dns('mx.zoho.com',bad);
      await assert.rejects(observeOwnerMailboxProviders(a,b),/provider_unknown/);
    }
    primary=dns('mx.zoho.com');
    secondary=dns('smtpin2.zoho.com');
    await assert.rejects(observeOwnerMailboxProviders(a,b),/second_mail_provider/);
    secondary=dns('example.mail.protection.outlook.com');
    await assert.rejects(observeOwnerMailboxProviders(a,b),/provider_unknown/);
    primary=dns('smtp.google.com');
    assert.equal((await observeOwnerMailboxProviders(a,b)).resend,'microsoft');
    secondary=dns('gmail-smtp-in.l.google.com');
    await assert.rejects(observeOwnerMailboxProviders(a,b),/second_mail_provider/);
  } finally {globalThis.fetch=original;}
});
test('staging failures expose a fixed category without domains, recipients or response details',async()=>{
  const original=globalThis.fetch;
  const a='private@first.invalid',b='private@second.invalid';
  const expect=(category,first=a,second=b)=>assert.rejects(()=>observeMailboxProviders(first,second),error=>{
    assert.ok(error instanceof MailboxObservationError);
    assert.equal(error.category,category);
    assert.doesNotMatch(String(error)+JSON.stringify(error),/private|first\.invalid|second\.invalid|@/);
    return true;
  });
  try {
    await expect('primary_missing','');
    await expect('secondary_invalid',a,b+' ');
    await expect('same_domain',a,a);
    for(const [category,reply] of [
      ['dns_transport',()=>{throw Error('private');}],
      ['dns_http',()=>new Response('private',{status:503})],
      ['dns_redirect',()=>new Response(null,{status:302})],
      ['dns_json',()=>new Response('private')],
      ['dns_answer',()=>Response.json({Status:2})],
      ['mx_unrecognized',()=>Response.json(dns('private.invalid'))],
    ]) {
      globalThis.fetch=async url=>url.includes('first.invalid')?Response.json(dns('smtp.google.com')):reply();
      await expect('secondary_'+category);
    }
    globalThis.fetch=async()=>Response.json(dns('smtp.google.com'));
    await expect('same_provider');
  } finally {globalThis.fetch=original;}
});
test('Gmail inbound MX and its four alternates are one provider',()=>{
  const primary='gmail-smtp-in.l.google.com';
  const hosts=[primary,...[1,2,3,4].map(i=>'alt'+i+'.'+primary)];
  assert.equal(classifyMailboxMx(dns(...hosts)),'google');
  for(const host of ['alt5.'+primary,'fake.'+primary,primary+'.invalid','bad'+primary,'example.mail.protection.outlook.com'])
    assert.throws(()=>classifyMailboxMx(dns(...hosts,host)),/provider_unknown/);
});
test('provider classification is independent of recipient domain or plus alias',()=>{
  assert.equal(mailboxDomain('local+fixture@Example.invalid'),'example.invalid');
  for(const email of ['missing','local@bad..invalid','local@127.0.0.1','local@a.invalid/path'])assert.throws(()=>mailboxDomain(email));
  for(const host of ['smtp.google.com','aspmx.l.google.com','alt1.aspmx.l.google.com','alt1.aspmx.googlemail.com'])assert.equal(classifyMailboxMx(dns(host)),'google');
  assert.equal(classifyMailboxMx(dns('example.mail.protection.outlook.com')),'microsoft');
  for(const body of [null,{}, {Status:3}, {Status:0,TC:true,Answer:[]},dns(),dns('attacker.invalid'),dns('smtp.google.com.attacker.invalid'),dns('smtp.google.com','example.mail.protection.outlook.com'),{Status:0,Answer:[{type:15}]}])assert.throws(()=>classifyMailboxMx(body),/provider_unknown/);
});
test('bounded DNS observation requires different known providers, never exposes recipient addresses',async()=>{
  const original=globalThis.fetch;
  try {
    globalThis.fetch=async(url,options)=>{
      assert.ok(!url.includes('local%40'));assert.equal(options.headers.accept,'application/dns-json');assert.equal(options.redirect,'manual');assert.ok(options.signal);
      return Response.json(dns(url.includes('first.invalid')?'smtp.google.com':'example.mail.protection.outlook.com'));
    };
    const proof=await observeMailboxProviders('local@first.invalid','local@second.invalid');
    assert.equal(proof.initial,'google');assert.equal(proof.resend,'microsoft');assert.ok(!JSON.stringify(proof).includes('invalid'));
    await assert.rejects(()=>observeMailboxProviders('local@first.invalid','other@first.invalid'),/second_mail_provider/);
    globalThis.fetch=async()=>Response.json(dns('smtp.google.com'));
    await assert.rejects(()=>observeMailboxProviders('local@first.invalid','other@second.invalid'),/second_mail_provider/);
    globalThis.fetch=async()=>new Response(null,{status:503});
    await assert.rejects(()=>observeMailboxProviders('local@first.invalid','other@second.invalid'),/provider_unknown/);
    globalThis.fetch=async()=>{throw new Error('private network detail');};
    await assert.rejects(()=>observeMailboxProviders('local@first.invalid','other@second.invalid'),/^Error: acceptance_mailbox_provider_unknown$/);
  } finally {globalThis.fetch=original;}
});
test('DNS redirects fail closed even with a valid provider body, and malformed responses stay sanitized',async()=>{
  const original=globalThis.fetch;
  try {
    for(const status of [301,302,303,307,308]) {
      let calls=0;
      globalThis.fetch=async(url,options)=>{
        calls+=1;assert.equal(options.redirect,'manual');assert.ok(url.startsWith('https://cloudflare-dns.com/dns-query?'));
        return Response.json(dns(url.includes('first.invalid')?'smtp.google.com':'example.mail.protection.outlook.com'),
          {status,headers:{location:'https://must-not-follow.example.invalid/'}});
      };
      await assert.rejects(()=>observeMailboxProviders('local@first.invalid','other@second.invalid'),/^Error: acceptance_mailbox_provider_unknown$/);
      assert.equal(calls,2);
    }
    globalThis.fetch=async()=>new Response('<html>synthetic private detail</html>');
    await assert.rejects(()=>observeMailboxProviders('local@first.invalid','other@second.invalid'),/^Error: acceptance_mailbox_provider_unknown$/);
  } finally {globalThis.fetch=original;}
});
