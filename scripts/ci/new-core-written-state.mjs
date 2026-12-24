import {readFileSync} from 'node:fs';
import {isDeepStrictEqual as same} from 'node:util';
import {inlineDigest} from './new-core-inline-review.mjs';

const stage=JSON.parse(readFileSync('infrastructure/cloudflare/new-core-forward-placement.json'));
export const baseline={
  "inventorySha256": "db8f7b3d5571100d46ef6b56c4c03259bf13c2479c0276a11ab0282409eac8de",
  "tables": 102,
  "sequences": 0,
  "facts": {
    "migrations": "a8d7f9ec00e5788065dc68d3d705ffe1fb21a8c5e6422d34deeb0d18e4ce0880",
    "schema": "51d184f07ba40120f8d51603cc0006d48235942f3bc6b3f0918fbfd2c79ebdfb",
    "acl": "ac0a0083411e2de56cfed47a63cc8686c8a60b992a87a0027dde427d52c306d0",
    "counts": {
      "ins": "68",
      "upd": "25",
      "del": "0",
      "boot": "2026-12-18T10:13:11.427Z",
      "reset": null
    },
    "effects": {
      "users": 2,
      "credentials": 1,
      "outstanding": 0,
      "holds": 0,
      "objects": 0,
      "exports": 0,
      "queued": 1,
      "ambiguous": 0
    },
    "pressure": {
      "maximum": 50,
      "reserved": 3,
      "clients": 0,
      "lock_waiters": 0,
      "prepared": 0
    },
    "matrix": "d79644ca61a6290e1456d23589ca0f3ed24eebfa92545f93fca63f72de8caf2f",
    "entries": 4619
  }
};

export function compareWritten(marker,now,after=stage.snapshotAt) {
  const {branch,snapshotAt,inventorySha256,tables,sequences,facts}=marker;
  const {maximum,reserved,clients,lock_waiters,prepared}=facts.pressure;
  const pressure={maximum,reserved,clients,lock_waiters,prepared};
  const projection=JSON.parse(JSON.stringify({inventorySha256,tables,sequences,facts:{...facts,pressure}}));
  const digest=inlineDigest(projection);
  const at=Date.parse(snapshotAt);
  const differences=[];
  if(inlineDigest(baseline)!==stage.snapshotDigest) differences.push('baseline');
  if(branch!=='xwkb9quljkzd') differences.push('branch');
  if(!(at>Date.parse(after))) differences.push('checkpoint');
  if(!(at<=now)) differences.push('clock');
  if(!(now-at<120000)) differences.push('stale');
  if(!same(pressure,stage.capacity)) differences.push('capacity');
  if(digest!==stage.snapshotDigest) {
    differences.push('digest');
    const actual=projection.facts, expected=baseline.facts;
    if(inventorySha256!==baseline.inventorySha256) differences.push('inventory');
    if(tables!==baseline.tables || sequences!==baseline.sequences) differences.push('relations');
    for(const key of ['migrations','schema','acl','matrix','entries','effects','pressure'])
      if(!same(actual[key],expected[key])) differences.push(key);
    for(const key of ['boot','reset','ins','upd','del'])
      if(!same(actual.counts?.[key],expected.counts[key])) differences.push(key);
  }
  return {snapshotAt:Number.isFinite(at)?new Date(at).toISOString():null,digest,differences};
}
