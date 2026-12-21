'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');
const { points, values } = require('./fixtures/srh');
const slo = require('./fixtures/slo');
const stho = require('./fixtures/stho');
const swdm = require('./fixtures/swdm');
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

for (const model of ['HmIP-SRH', 'HmIP-SLO', 'HmIP-STHO-A', 'HmIP-SWDM-2']) {
  test(`${model} pairing adds a connection then navigates to real device discovery`, async t => {
    const dom = new JSDOM(fs.readFileSync(`drivers/${model}/pair/connect.html`, 'utf8'), { runScripts: 'outside-only' });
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
    vm.runInContext(fs.readFileSync(`drivers/${model}/pair/connect.js`, 'utf8'), dom.getInternalVMContext());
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
}

test('settings display all four models and contact transitions and update or remove each sensor independently', async t => {
  const dom = new JSDOM(fs.readFileSync('settings/index.html', 'utf8'), { runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const events = new Map();
  const devices = [
    { id: 'handle', model: 'HmIP-SRH', serial: 'TESTSRH001', name: 'Window', available: true,
      datapoints: points.map(point => ({ ...point, pv: values[point.topic], current: true })) },
    { id: 'light', model: 'HmIP-SLO', serial: slo.serial, name: '<b>Garden</b>', available: true,
      datapoints: slo.points.map(point => ({ ...point, pv: slo.values[point.topic], current: true })) },
    { id: 'climate', model: 'HmIP-STHO-A', serial: stho.serial, name: 'Outdoor', available: true,
      datapoints: stho.points.map(point => ({ ...point, pv: stho.values[point.topic], current: true })) },
    { id: 'contact', model: 'HmIP-SWDM-2', serial: swdm.serial, name: 'Door', available: true,
      datapoints: swdm.points.map(point => ({ ...point, pv: swdm.values[point.topic], current: true })) },
  ];
  const homey = {
    __: translate, ready() {}, on: (name, callback) => events.set(name, callback),
    api(method, path, body, callback) { callback(null, path === '/devices' ? devices : []); },
    confirm() {},
  };
  vm.runInContext(fs.readFileSync('settings/settings.js', 'utf8'), dom.getInternalVMContext());
  dom.window.onHomeyReady(homey);
  const { document } = dom.window;
  await until(() => document.querySelectorAll('article').length === 4);
  const contact = document.querySelector('[data-id="contact"]');
  assert.equal(contact.querySelectorAll('tbody tr').length, swdm.points.length);
  const changedContact = structuredClone(devices[3]);
  changedContact.revision = 1;
  for (const v of [1, 0, 1]) {
    changedContact.revision++;
    changedContact.datapoints.find(point => point.id === 'STATE').pv = { v, ts: 2000, s: 0 };
    events.get('srh_device')(changedContact);
    const row = [...contact.querySelectorAll('tbody tr')].find(row => row.cells[0].textContent === '3/STATE');
    assert.equal(row.cells[1].textContent, String(v));
  }
  const climate = document.querySelector('[data-id="climate"]');
  assert.equal(climate.querySelectorAll('tbody tr').length, stho.points.length);
  assert.match(climate.textContent, /TEMPERATURE_OUT_OF_RANGE/);
  const changedClimate = structuredClone(devices[2]);
  changedClimate.revision = 2;
  changedClimate.datapoints.find(point => point.id === 'ACTUAL_TEMPERATURE').pv = { v: -12.3, ts: 2000, s: 0 };
  events.get('srh_device')(changedClimate);
  assert.match(climate.textContent, /-12.3/);
  const light = document.querySelector('[data-id="light"]');
  assert.equal(light.querySelector('h3').textContent, '<b>Garden</b>');
  assert.equal(light.querySelectorAll('b').length, 0);
  assert.equal(light.querySelectorAll('tbody tr').length, slo.points.length);
  assert.match(light.textContent, /DECISION_VALUE/);
  assert.match(light.textContent, /CURRENT_ILLUMINATION_STATUS/);
  const updated = structuredClone(devices[1]);
  updated.revision = 2;
  updated.datapoints.find(point => point.id === 'AVERAGE_ILLUMINATION').pv = { v: 300.5, ts: 2000, s: 0 };
  events.get('srh_device')(updated);
  const row = [...light.querySelectorAll('tbody tr')].find(row => row.cells[0].textContent === '3/AVERAGE_ILLUMINATION');
  assert.equal(row.cells[1].textContent, '300.5');
  updated.revision = 3;
  updated.available = false;
  updated.reason = 'device.bridge_offline';
  for (const point of updated.datapoints) point.current = false;
  events.get('srh_device')(updated);
  assert.equal(light.querySelectorAll('tbody .stale').length, slo.points.length);
  assert.match(light.querySelector('p').textContent, /CCU-Jack is offline/);
  events.get('srh_removed')('light');
  assert.equal(document.querySelectorAll('article').length, 3);
  assert.equal(document.getElementById('empty').hidden, true);
  events.get('srh_removed')('contact');
  assert.equal(document.querySelectorAll('article').length, 2);
  assert.match(climate.textContent, /-12.3/);
  events.get('srh_removed')('climate');
  assert.equal(document.querySelectorAll('article').length, 1);
  events.get('srh_removed')('handle');
  assert.equal(document.getElementById('empty').hidden, false);
});
