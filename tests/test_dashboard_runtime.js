'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Two views may request the same data while the first script is still in flight.
const markers = [
  {dataset: {views: 'training focus', viewSrc: 'bank.js', viewGlobal: 'BANK', viewIntegrity: 'sha256-bank'}},
  {dataset: {views: 'training', viewSrc: 'tags.js', viewGlobal: 'TAGS'}}
];
const requests = [];
const document = {
  querySelectorAll: () => markers,
  createElement: () => ({remove() { this.removed = true; }}),
  body: {appendChild(script) { requests.push(script); }}
};
const window = {};
vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, '../dashboard-runtime.js'), 'utf8'), {window, document});

async function checkLoading() {
  const load = window.SamuraiRuntime.viewAssets();
  assert.equal(load('overview'), null);
  const training = load('training');
  const focus = load('focus');
  assert.deepEqual(requests.map(script => script.src), ['bank.js', 'tags.js']);
  const [bank, tags] = requests;
  assert.equal(bank.integrity, 'sha256-bank');
  window.BANK = {};
  bank.onload();
  tags.onerror();
  await Promise.all([focus, assert.rejects(training, /tags\.js/)]);
  assert.ok(bank.removed && tags.removed);

  const retry = load('training');
  assert.equal(requests.length, 3);
  assert.equal(requests[2].src, 'tags.js');
  requests[2].onload();
  await assert.rejects(retry, /Missing TAGS/);
  const working = load('training');
  window.TAGS = {};
  requests[3].onload();
  await working;
  assert.equal(load('training'), null);
  assert.equal(load('focus'), null);
  assert.equal(requests.length, 4);
}

checkLoading().catch(error => { console.error(error); process.exitCode = 1; });
