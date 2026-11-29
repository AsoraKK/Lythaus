import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const responses = JSON.parse(readFileSync(0,'utf8'));
const prefix = 'https://api.github.com/repos/' + process.env.GITHUB_REPOSITORY + '/';
globalThis.fetch = async (url, options) => {
  assert.equal(options.method ?? 'GET','GET');
  const path = url.startsWith(prefix) ? url.slice(prefix.length) : url;
  assert.ok(Object.hasOwn(responses,path),path);
  console.log(path);
  return Response.json(responses[path]);
};
