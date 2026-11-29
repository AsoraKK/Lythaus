import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const responses = JSON.parse(readFileSync(0,'utf8'));
const prefix = 'https://api.github.com/repos/AsoraKK/Lythaus/';
globalThis.fetch = async (url, options) => {
  assert.equal(options.method ?? 'GET','GET');
  assert.ok(url.startsWith(prefix),url);
  const path = url.slice(prefix.length);
  assert.ok(Object.hasOwn(responses,path),path);
  console.log(path);
  return Response.json(responses[path]);
};
