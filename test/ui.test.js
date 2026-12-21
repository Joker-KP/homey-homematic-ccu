'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');
const { points, values } = require('./fixtures/srh');
const { until } = require('./helpers');
const locale = require('../locales/en.json');

function translate(key, params = {}) {
  const message = key.split('.').reduce((value, part) => value?.[part], locale) || key;
  return message.replace(/__(\w+)__/g, (match, name) => params[name] ?? match);
}

test('settings render every datapoint safely, update from push events and keep saved passwords blank', async t => {
  const dom = new JSDOM(fs.readFileSync('settings/index.html', 'utf8'), { runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const { document } = dom.window;
  const events = new Map();
  const requests = [];
  const device = {
    id: 'fixture-device', name: '<img src=x onerror=alert(1)>', serial: 'TESTSRH001', available: true,
    datapoints: points.map(point => ({ ...point, pv: values[point.topic], current: true, invalid: false })),
  };
  const connections = [{ id: 'fixture-ccu', name: 'Fixture CCU', restUrl: 'http://fixture:2121', mqttUrl: 'mqtt://fixture:1883', hasPassword: true }];
  const homey = {
    __: translate,
    ready() {},
    on: (name, callback) => events.set(name, callback),
    api(method, path, body, callback) {
      requests.push({ method, path, body });
      if (method === 'POST') callback(null, { id: 'fixture-ccu', found: 1 });
      else callback(null, path === '/connections' ? connections : [device]);
    },
    confirm() {},
  };
  vm.runInContext(fs.readFileSync('settings/settings.js', 'utf8'), dom.getInternalVMContext());
  dom.window.onHomeyReady(homey);
  await until(() => document.querySelectorAll('tbody tr').length === points.length);
  assert.equal(document.querySelector('h3').textContent, device.name);
  assert.equal(document.querySelectorAll('article img').length, 0);
  assert.equal(document.getElementById('empty').hidden, true);
  assert.match(document.querySelector('tbody').textContent, /CONFIG_PENDING/);
  assert.match(document.querySelector('tbody').textContent, /RSSI_PEER/);
  assert.match(document.querySelector('tbody').textContent, /RSSI_DEVICE/);
  const updated = { ...structuredClone(device), revision: 2 };
  updated.datapoints.find(point => point.id === 'STATE').pv = { v: 2, ts: 2000, s: 0 };
  updated.datapoints.find(point => point.id === 'RSSI_PEER').pv = { v: 0, ts: 2000, s: 100 };
  events.get('srh_device')(updated);
  const peerRow = [...document.querySelectorAll('tbody tr')].find(row => row.textContent.includes('0/RSSI_PEER'));
  assert.equal(peerRow.cells[1].textContent, '0');
  assert.equal(peerRow.cells[3].textContent, '100');
  const stateRow = [...document.querySelectorAll('tbody tr')].find(row => row.textContent.includes('1/STATE'));
  assert.equal(stateRow.cells[1].textContent, '2');
  events.get('srh_device')({ ...device, revision: 1 });
  const currentRow = [...document.querySelectorAll('tbody tr')].find(row => row.textContent.includes('1/STATE'));
  assert.equal(currentRow.cells[1].textContent, '2');
  events.get('srh_device')({ ...updated, revision: 3, available: false, reason: 'device.fault', errorCode: 1 });
  assert.equal(document.querySelector('article p').textContent,
    'TESTSRH001 · The sensor reports a device error. Error code: 1');
  events.get('srh_device')({ ...updated, revision: 4, available: false, reason: 'device.fault', errorCode: 7 });
  assert.equal(document.querySelector('article p').textContent,
    'TESTSRH001 · The sensor reports a device error. Error code: 7');
  events.get('srh_device')({ ...updated, revision: 5, available: true, reason: null, errorCode: 0 });
  assert.equal(document.querySelector('article p').textContent, 'TESTSRH001 · Available');
  const select = document.getElementById('connection');
  select.value = 'fixture-ccu';
  select.dispatchEvent(new dom.window.Event('change'));
  assert.equal(document.getElementById('password').value, '');
  document.getElementById('connection-form').dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
  await until(() => requests.some(request => request.method === 'POST'));
  const saved = requests.find(request => request.method === 'POST');
  assert.equal(saved.body.password, '');
  assert.equal(saved.body.clearPassword, false);
  assert.equal(requests.filter(request => request.path === '/devices').length, 1);
  events.get('srh_removed')(device.id);
  assert.equal(document.querySelectorAll('article').length, 0);
  assert.equal(document.getElementById('empty').hidden, false);
});

test('pairing adds a connection then navigates to real device discovery', async t => {
  const dom = new JSDOM(fs.readFileSync('drivers/HmIP-SRH/pair/connect.html', 'utf8'), { runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const calls = [];
  dom.window.Homey = {
    __: translate, setTitle() {},
    async emit(name, data) {
      calls.push({ name, data });
      if (name === 'connections') return [];
      if (name === 'save_connection') return { id: 'fixture-ccu', found: 1 };
    },
    async showView(view) { calls.push({ name: 'view', data: view }); },
  };
  vm.runInContext(fs.readFileSync('drivers/HmIP-SRH/pair/connect.js', 'utf8'), dom.getInternalVMContext());
  const { document } = dom.window;
  await until(() => document.querySelectorAll('option').length === 1);
  document.getElementById('restUrl').value = 'http://fixture:2121';
  document.getElementById('mqttUrl').value = 'mqtt://fixture:1883';
  document.getElementById('username').value = 'fixture-user';
  document.getElementById('password').value = 'fixture-password';
  document.getElementById('connection-form').dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
  await until(() => calls.some(call => call.name === 'view'));
  assert.equal(calls.find(call => call.name === 'view').data, 'list_devices');
  assert.equal(calls.find(call => call.name === 'select_connection').data, 'fixture-ccu');
  assert.equal(document.getElementById('password').value, '');
});
