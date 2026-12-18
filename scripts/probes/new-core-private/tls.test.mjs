import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { checkServerIdentity } from 'node:tls';
import { verifyProxy } from './tls.mjs';

test('TLS requires PostgreSQL SSL acceptance and authorized endpoint identity',async()=>{
  for (const mode of ['plain','no-cert','obsolete','valid']) {
    let upgrades=0,closed=0;
    const raw=Object.assign(new EventEmitter(),{
      write(packet) {
        assert.equal(packet.toString('hex'),'0000000804d2162f');
        queueMicrotask(()=>raw.emit('data',Buffer.from(mode==='plain'?'N':'S')));
      },
      destroy(){closed++;},
    });
    const open=({host,port})=>{
      assert.equal(host,'aws-eu-central-1-2.pg.psdb.cloud');
      assert.equal(port,5432);
      queueMicrotask(()=>raw.emit('connect'));
      return raw;
    };
    const upgrade=options=>{
      upgrades++;
      assert.equal(options.socket,raw);
      assert.equal(options.rejectUnauthorized,true);
      assert.equal(options.servername,'aws-eu-central-1-2.pg.psdb.cloud');
      assert.equal(options.checkServerIdentity,checkServerIdentity);
      assert.equal(options.minVersion,'TLSv1.2');
      const socket=Object.assign(new EventEmitter(),{
        authorized:mode!=='no-cert',getProtocol:()=>mode==='obsolete'?'TLSv1':'TLSv1.3',destroy(){closed++;},
      });
      queueMicrotask(()=>socket.emit('secureConnect'));
      return socket;
    };
    if (mode==='valid') await verifyProxy(open,upgrade);
    else await assert.rejects(verifyProxy(open,upgrade),/proxy_tls_unverified/);
    assert.equal(upgrades,mode==='plain'?0:1);
    assert.equal(closed,upgrades+1);
  }
});
