import { connect } from 'node:net';
import { connect as secure, checkServerIdentity } from 'node:tls';
import { expectedOrigin } from '../../ci/new-core-admin-hyperdrive-inventory.mjs';

export function verifyProxy(open = connect, upgrade = secure) {
  return new Promise((resolve,reject)=>{
    const { host, port } = expectedOrigin;
    if (host!=='aws-eu-central-1-2.pg.psdb.cloud' || port!==5432) return reject(Error('wrong_origin'));
    let socket, raw, done=false;
    function finish(ok=false) {
      if (done) return;
      done=true;
      clearTimeout(timer);
      socket?.destroy();
      raw?.destroy();
      if (ok) resolve();
      else reject(Error('proxy_tls_unverified'));
    }
    const timer=setTimeout(()=>finish(),8000);
    raw=open({host,port});
    raw.once('error',()=>finish());
    raw.once('close',()=>finish());
    raw.once('connect',()=>raw.write(Buffer.from('0000000804d2162f','hex')));
    raw.once('data',data=>{
      if (done || data.length!==1 || data[0]!==83) return finish();
      try {
        socket=upgrade({ socket:raw, servername:host, minVersion:'TLSv1.2', rejectUnauthorized:true, checkServerIdentity });
        socket.once('error',()=>finish());
        socket.once('secureConnect',()=>finish(socket.authorized===true && ['TLSv1.2','TLSv1.3'].includes(socket.getProtocol())));
      } catch { finish(); }
    });
  });
}
