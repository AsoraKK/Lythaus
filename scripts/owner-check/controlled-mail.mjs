import { ownerDatabase, query } from '@lythaus/db';
import { verifyTransactionalEmailDispatchMessage } from '../../packages/security/src/transactional-email-dispatch.ts';
import { dispatchTransactionalEmailQueueMessage } from '../../apps/lythaus-jobs/src/transactional-email-runtime.ts';
import { checksum } from './application-authority.mjs';

const ensure=x=>{if(!x) throw Error('owner_mail_denied');};

export async function deliverOnce(provider,permit,version,id,mail,send) {
  ensure(permit.mail===true && typeof mail.to==='string' && !mail.cc && !mail.bcc && !mail.replyTo
    && mail.from?.email==='no-reply@mail.lythaus.co'
    && !/[\s,;<>]/.test(mail.to) && permit.mailPins.includes(await checksum(
      'lythaus:owner-mail:v1:'+version.tag+':'+mail.to.toLowerCase())));
  const deadline=permit.cutoff-30000;
  ensure(Date.now()<deadline && await provider.current(permit.stamp,deadline));
  const claim=await checksum('lythaus:dispatch:'+id);
  ensure(await provider.reserve(permit.stamp,deadline,'dispatch',claim));
  ensure(await provider.current(permit.stamp,deadline) && Date.now()<deadline);
  try {
    const result=await send(mail);
    ensure(result?.messageId && Date.now()<permit.cutoff && await provider.current(permit.stamp,permit.cutoff));
    console.log(JSON.stringify({event:'owner_dispatch_accepted',claim}));
    return result;
  } catch {
    console.error(JSON.stringify({event:'owner_dispatch_uncertain',claim}));
    throw Error('owner_dispatch_uncertain');
  }
}

export async function controlledMail(env,message,assertion,stamp) {
  const provider=env.OWNER_AUTHORITY;
  const version={id:env.WORKER_VERSION.id,tag:env.WORKER_VERSION.tag};
  const permit=await provider.authorize('jobs',version,assertion);
  ensure(permit.mail && stamp===permit.stamp && Date.now()+35000<permit.cutoff);
  const hint=await verifyTransactionalEmailDispatchMessage(message,env.TRANSACTIONAL_EMAIL_ENCRYPTION_KEY_V1);
  ensure(hint);
  const controller=new AbortController();
  const binding=ownerDatabase(env.DB_JOBS_FRESH,{role:'pscale_api_hmrt4jathnoj',
    signal:controller.signal,cutoff:permit.cutoff,current:()=>provider.current(stamp,permit.cutoff),
    uncertain(){controller.abort();console.error(JSON.stringify({event:'owner_mail_commit_uncertain'}));}});
  const eligible=await query(binding,`SELECT 1 FROM system.transactional_email_outbox
    WHERE id=$1 AND created_at >= $2::timestamptz AND state='queued'
    AND purpose IN ('verification','password_reset','password_changed')`,[hint.outboxId,permit.from]);
  ensure(eligible.rowCount===1);
  const result=await dispatchTransactionalEmailQueueMessage({
    DB_JOBS_FRESH:binding,restrictedMailSince:permit.from,EMAIL_PROVIDER_MODE:'cloudflare',EMAIL_FROM:'no-reply@mail.lythaus.co',
    ENVIRONMENT:'production',EMAIL_VERIFICATION_BASE_URL:'https://app.lythaus.co/verify-email',
    EMAIL_PASSWORD_RESET_BASE_URL:'https://app.lythaus.co/reset-password',
    EMAIL:{send:mail=>deliverOnce(provider,permit,version,hint.outboxId,mail,m=>env.EMAIL.send(m))},
    TRANSACTIONAL_EMAIL_ENCRYPTION_KEY_V1:env.TRANSACTIONAL_EMAIL_ENCRYPTION_KEY_V1,
    TRANSACTIONAL_EMAIL_DISPATCH_ENABLED:'true',
  },message);
  ensure(result.retryAfterSeconds===null);
}
