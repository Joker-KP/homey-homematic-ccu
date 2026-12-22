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
const ps = require('./fixtures/ps');
const sci = require('./fixtures/sci');
const wrc6 = require('./fixtures/wrc6');
const { until } = require('./helpers');
const locale = require('../locales/en.json');
const discoveredCcu = {
  type: 'eQ3-HmIP-CCU3-App', serial: 'TESTCCU001', address: '192.0.2.10', ccuSerial: 'TESTCCU001',
  restUrl: 'https://192.0.2.10:2122', mqttUrl: 'mqtts://192.0.2.10:8883', name: 'CCU3 (TESTCCU001)',
};

function translate(key, params = {}) {
  const message = key.split('.').reduce((value, part) => value?.[part], locale) || key;
  return message.replace(/__(\w+)__/g, (match, name) => params[name] ?? match);
}

async function settingsPage(t, { connections = [], devices = [], tab, language = 'en', failPath, handleRequest } = {}) {
  const dom = new JSDOM(fs.readFileSync('settings/index.html', 'utf8'), {
    runScripts: 'outside-only', url: 'https://settings.test/',
  });
  t.after(() => dom.window.close());
  if (tab) dom.window.localStorage.setItem('homematic.settings.tab', tab);
  const events = new Map();
  const requests = [];
  const messages = require(`../locales/${language}.json`);
  const homey = {
    __(key, params = {}) {
      const message = key.split('.').reduce((value, part) => value?.[part], messages) || key;
      return message.replace(/__(\w+)__/g, (match, name) => params[name] ?? match);
    },
    ready() {}, confirm() {}, on: (name, callback) => events.set(name, callback),
    api(method, path, body, callback) {
      requests.push({ method, path, body });
      if (handleRequest) return handleRequest(method, path, body, callback);
      if (path === failPath) callback(new Error('Fixture load failure'));
      else callback(null, path === '/connections' ? connections : devices);
    },
  };
  vm.runInContext(fs.readFileSync('settings/settings.js', 'utf8'), dom.getInternalVMContext());
  dom.window.onHomeyReady(homey);
  await until(() => requests.length === 2);
  // Both initial API calls have resolved before returning the view.
  await Promise.resolve();
  return { dom, document: dom.window.document, events, requests };
}

for (const language of ['en', 'pl']) {
  test(`settings save numeric recovery waits and sync the saved connection without applying drafts in ${language}`, async t => {
    const config = { id: 'fixture/ccu', name: 'CCU', restUrl: 'https://saved.local:2122',
      mqttUrl: 'mqtts://saved.local:8883', hasPassword: true };
    const connections = [config, { ...config, id: 'zero', recoveryDelay: 0 }];
    const messages = require(`../locales/${language}.json`);
    let respond;
    const { dom, document, requests } = await settingsPage(t, { language,
      handleRequest(method, path, body, callback) {
        if (path.endsWith('/sync')) respond = callback;
        else if (method === 'POST') {
          Object.assign(config, body);
          callback(null, { id: config.id, found: 2 });
        } else callback(null, path === '/connections' ? connections : []);
      },
    });
    const select = document.getElementById('connection');
    const delay = document.getElementById('recoveryDelay');
    const sync = document.getElementById('sync-now');
    const choose = id => {
      select.value = id;
      select.dispatchEvent(new dom.window.Event('change'));
    };
    assert.equal(delay.value, '120');
    assert.equal(sync.disabled, true);
    choose('zero');
    assert.equal(delay.value, '0');
    choose(config.id);
    assert.equal(delay.value, '120');
    assert.equal(sync.disabled, false);
    for (const value of ['-1', '3601', '1.5', '']) {
      delay.value = value;
      assert.equal(delay.checkValidity(), false);
    }
    const draft = { restUrl: 'https://draft.local:2122', password: 'unsaved-fixture-secret', recoveryDelay: '7' };
    for (const [key, value] of Object.entries(draft)) document.getElementById(key).value = value;
    sync.click();
    sync.click();
    assert.equal(sync.disabled, true);
    assert.equal(select.disabled, true);
    assert.equal(document.getElementById('save').disabled, true);
    assert.equal(requests.length, 3);
    assert.equal(requests.at(-1).method, 'POST');
    assert.equal(requests.at(-1).path, '/connections/fixture%2Fccu/sync');
    assert.equal(requests.at(-1).body, null);
    respond(null, { count: 2 });
    await until(() => !sync.disabled);
    assert.equal(document.getElementById('status').textContent,
      messages.settings.sync_requested.replace('__count__', '2'));
    for (const [key, value] of Object.entries(draft)) assert.equal(document.getElementById(key).value, value);
    assert.equal(config.restUrl, 'https://saved.local:2122');
    sync.click();
    respond(new Error(messages.errors.sync_offline));
    await until(() => !sync.disabled);
    assert.equal(document.getElementById('status').textContent, messages.errors.sync_offline);
    delay.value = '0';
    document.getElementById('connection-form').dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
    await until(() => !document.getElementById('save').disabled);
    const saved = requests.find(request => request.method === 'POST' && request.path === '/connections');
    assert.equal(saved.body.recoveryDelay, 0);
    assert.equal(delay.value, '0');
    choose('');
    assert.equal(delay.value, '120');
    assert.equal(sync.disabled, true);
  });
}

test('settings put CCU connections first, group the form and preserve drafts and live updates across tabs', async t => {
  const device = { id: 'window', name: 'Window', model: 'HmIP-SRH', serial: 'TESTSRH001', available: true,
    capabilities: { homematic_rhs_state: '0', measure_battery: 84 },
    datapoints: points.map(point => ({ ...point, pv: values[point.topic], current: true })) };
  const { dom, document, events, requests } = await settingsPage(t, { devices: [device] });
  const [connectionsTab, devicesTab] = document.querySelectorAll('[role="tab"]');
  assert.equal(connectionsTab.textContent, 'CCU connections');
  assert.equal(devicesTab.textContent, 'Live devices');
  assert.equal(connectionsTab.getAttribute('aria-selected'), 'true');
  assert.equal(document.getElementById('connections-panel').hidden, false);
  assert.equal(document.getElementById('devices-panel').hidden, true);
  assert.equal(document.querySelectorAll('#connection-form fieldset legend').length, 3);
  assert.equal(document.querySelector('.connection-help').open, false);
  assert.equal(document.querySelector('.datapoint-details').open, false);
  const draft = { name: 'Unsaved name', restUrl: 'https://draft.local:2122', mqttUrl: 'mqtts://draft.local:8883',
    username: 'fixture-user', password: 'fixture-secret', ca: 'unsaved fixture CA' };
  for (const [field, value] of Object.entries(draft)) document.getElementById(field).value = value;
  devicesTab.click();
  assert.equal(document.getElementById('connections-panel').hidden, true);
  assert.equal(document.getElementById('devices-panel').hidden, false);
  const details = document.querySelector('.datapoint-details');
  details.open = true;
  const summary = details.querySelector('summary');
  summary.tabIndex = 0;
  summary.focus();
  const updated = { ...structuredClone(device), revision: 1, capabilities: { homematic_rhs_state: '2', measure_battery: 84 } };
  updated.datapoints.find(point => point.id === 'STATE').pv = { v: 2, ts: 2000, s: 0 };
  events.get('srh_device')(updated);
  assert.equal(document.activeElement, summary);
  assert.equal(document.querySelector('.datapoint-details'), details);
  assert.equal(details.open, true);
  assert.equal(document.querySelector('[data-capability="homematic_rhs_state"] dd').textContent, 'Open');
  connectionsTab.click();
  events.get('srh_device')({ ...updated, revision: 2, capabilities: { homematic_rhs_state: '1', measure_battery: 84 } });
  devicesTab.click();
  assert.equal(document.querySelector('[data-capability="homematic_rhs_state"] dd').textContent, 'Tilted');
  assert.equal(details.open, true);
  for (const [field, value] of Object.entries(draft)) assert.equal(document.getElementById(field).value, value);
  assert.equal(requests.length, 2);
  assert.equal(dom.window.localStorage.length, 1);
  assert.equal(dom.window.localStorage.getItem('homematic.settings.tab'), 'devices');
});

for (const language of ['en', 'pl']) {
  test(`settings distinguish availability from unknown ERROR_CODE and explain startup quality in ${language}`, async t => {
    const messages = require(`../locales/${language}.json`);
    const device = { id: 'plug', model: 'HmIP-PS-2', name: 'Plug', serial: ps.serial, available: true,
      errorCode: null, faultStatusUnknown: true, capabilities: { onoff: false },
      datapoints: ps.points.map(point => ({ ...point, current: true, invalid: false,
        pv: point.id === 'ERROR_CODE' ? { v: 0, ts: 0, s: 100 } : ps.values[point.topic] })) };
    const { document, events } = await settingsPage(t, { devices: [device], language });
    const health = document.querySelector('.device-health');
    assert.equal(health.textContent, `${ps.serial} · ${messages.settings.fault_unknown}`);
    assert.equal(health.classList.contains('is-available'), true);
    assert.equal(health.classList.contains('fault-unknown'), true);
    assert.equal(document.querySelector('[data-capability="onoff"] dd').textContent, messages.states.off);
    const row = [...document.querySelectorAll('tbody tr')].find(row => row.cells[0].textContent === '0/ERROR_CODE');
    assert.equal(row.cells[1].textContent, '0');
    assert.equal(row.cells[3].textContent, messages.settings.uncertain.replace('__status__', '100'));
    assert.equal(row.cells[4].textContent, '—');
    const updated = structuredClone(device);
    updated.faultStatusUnknown = false;
    updated.errorCode = 0;
    updated.revision = 1;
    updated.datapoints.find(point => point.id === 'ERROR_CODE').pv = { v: 0, ts: 2000, s: 0 };
    events.get('srh_device')(updated);
    assert.equal(health.textContent, `${ps.serial} · ${messages.settings.online}`);
    assert.equal(health.classList.contains('fault-unknown'), false);
    const recovered = [...document.querySelectorAll('tbody tr')].find(row => row.cells[0].textContent === '0/ERROR_CODE');
    assert.equal(recovered.cells[3].textContent, messages.settings.good);
    assert.notEqual(recovered.cells[4].textContent, '—');
  });
}

test('tabs restore the last view, support keyboard navigation and link empty sensors to connections', async t => {
  const { dom, document } = await settingsPage(t, { tab: 'devices', language: 'pl' });
  const [connectionsTab, devicesTab] = document.querySelectorAll('[role="tab"]');
  assert.equal(connectionsTab.textContent, 'Połączenia CCU');
  assert.equal(devicesTab.textContent, 'Urządzenia na żywo');
  assert.equal(document.getElementById('devices-panel').hidden, false);
  assert.equal(devicesTab.tabIndex, 0);
  assert.equal(connectionsTab.tabIndex, -1);
  for (const [source, key, expected] of [
    [devicesTab, 'ArrowRight', connectionsTab], [connectionsTab, 'ArrowLeft', devicesTab],
    [devicesTab, 'Home', connectionsTab], [connectionsTab, 'End', devicesTab],
  ]) {
    source.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key, cancelable: true }));
    assert.equal(document.activeElement, expected);
    assert.equal(expected.getAttribute('aria-selected'), 'true');
  }
  assert.equal(document.getElementById('empty').hidden, false);
  document.getElementById('go-connections').click();
  assert.equal(document.getElementById('connections-panel').hidden, false);
  assert.equal(document.activeElement, connectionsTab);
  assert.equal(dom.window.localStorage.getItem('homematic.settings.tab'), 'connections');
  const invalidPreference = await settingsPage(t, { tab: 'invalid' });
  assert.equal(invalidPreference.document.getElementById('connections-panel').hidden, false);
});

test('sensor summaries use validated capabilities, preserve zero/false and keep all raw and stale datapoints in details', async t => {
  const devices = [
    { id: 'handle', model: 'HmIP-SRH', name: '<img src=x>', serial: 'TESTSRH001', available: true,
      capabilities: { homematic_rhs_state: '0', measure_battery: 84 }, datapoints: [] },
    { id: 'light', model: 'HmIP-SLO', name: 'Light', serial: slo.serial, available: true,
      capabilities: { 'measure_luminance.current': null, 'measure_luminance.average': 0,
        'measure_luminance.lowest': 0, 'measure_luminance.highest': 400.5, measure_battery: 80 },
      datapoints: slo.points.map(point => ({ ...point, pv: slo.values[point.topic], current: true })) },
    { id: 'climate', model: 'HmIP-STHO-A', name: 'Outdoor', serial: stho.serial, available: true,
      capabilities: { measure_temperature: -5.3, measure_humidity: 0, measure_battery: null }, datapoints: [] },
    { id: 'contact', model: 'HmIP-SWDM-2', name: 'Contact', serial: swdm.serial, available: true,
      capabilities: { alarm_contact: false, measure_battery: 0 }, datapoints: [] },
  ];
  const { document, events } = await settingsPage(t, { devices, language: 'pl' });
  const reading = (id, capability) => document.querySelector(`[data-id="${id}"] [data-capability="${capability}"] dd`);
  assert.equal(reading('handle', 'homematic_rhs_state').textContent, 'Zamknięte');
  assert.equal(document.querySelector('[data-id="handle"] img'), null);
  assert.equal(reading('contact', 'alarm_contact').textContent, 'Zamknięte');
  assert.equal(reading('contact', 'measure_battery').textContent, '0 %');
  assert.equal(reading('climate', 'measure_temperature').textContent, `${(-5.3).toLocaleString()} °C`);
  assert.equal(reading('climate', 'measure_humidity').textContent, '0 %');
  assert.equal(reading('climate', 'measure_battery').textContent, '—');
  assert.equal(reading('light', 'measure_luminance.current').textContent, '—');
  assert.equal(reading('light', 'measure_luminance.average').textContent, '0 lx');
  assert.equal(document.querySelector('[data-id="light"] tbody').rows.length, slo.points.length);
  assert.equal(document.querySelector('[data-id="light"] details').open, false);
  events.get('srh_device')({ ...devices[1], revision: 1, available: false, reason: 'device.bridge_offline',
    capabilities: {}, datapoints: devices[1].datapoints.map(point => ({ ...point, current: false })) });
  assert.equal(reading('light', 'measure_luminance.average').textContent, '—');
  assert.match(document.querySelector('[data-id="light"] .device-health').textContent, /niedostępny/);
  assert.equal(document.querySelectorAll('[data-id="light"] tr.stale').length, slo.points.length);
  events.get('srh_device')({ ...devices[3], revision: 1, capabilities: { alarm_contact: true, measure_battery: 0 } });
  assert.equal(reading('contact', 'alarm_contact').textContent, 'Otwarte');
});

for (const language of ['en', 'pl']) {
  test(`SCI settings show validated contact and tamper alarms and every datapoint in ${language}`, async t => {
    const device = { id: 'interface', model: 'HmIP-SCI', name: 'Wired contact', serial: sci.serial, available: true,
      capabilities: { alarm_contact: false, alarm_tamper: false, measure_battery: 0 },
      datapoints: sci.points.map(point => ({ ...point, pv: sci.values[point.topic], current: true })) };
    const { document, events } = await settingsPage(t, { devices: [device], language });
    const messages = require(`../locales/${language}.json`);
    const reading = capability => document.querySelector(`[data-capability="${capability}"] dd`);
    assert.equal(reading('alarm_contact').textContent, messages.states['0']);
    assert.equal(reading('alarm_tamper').textContent, messages.states.no_alarm);
    assert.equal(reading('measure_battery').textContent, '0 %');
    assert.equal(document.querySelectorAll('tbody tr').length, sci.points.length);
    assert.match(document.querySelector('tbody').textContent, /SABOTAGE/);
    assert.match(document.querySelector('tbody').textContent, /INSTALL_TEST/);
    events.get('srh_device')({ ...device, revision: 1,
      capabilities: { alarm_contact: true, alarm_tamper: true, measure_battery: 80 } });
    assert.equal(reading('alarm_contact').textContent, messages.states['2']);
    assert.equal(reading('alarm_tamper').textContent, messages.states.alarm);
    events.get('srh_device')({ ...device, revision: 2, available: false, reason: 'device.bridge_offline',
      capabilities: {}, datapoints: device.datapoints.map(point => ({ ...point, current: false })) });
    for (const capability of ['alarm_contact', 'alarm_tamper', 'measure_battery']) {
      assert.equal(reading(capability).textContent, '—');
    }
    assert.equal(document.querySelectorAll('tbody tr.stale').length, sci.points.length);
  });

  test(`PS-2 settings show live relay feedback, device temperature and every datapoint without a battery in ${language}`, async t => {
    const device = { id: 'plug', model: 'HmIP-PS-2', name: 'Plug', serial: ps.serial, available: true,
      capabilities: { onoff: false, measure_temperature: 0 },
      datapoints: ps.points.map(point => ({ ...point, pv: ps.values[point.topic], current: true })) };
    const { document, events } = await settingsPage(t, { devices: [device], language });
    const container = document.querySelector('[data-id="plug"]');
    const reading = container.querySelector('[data-capability="onoff"] dd');
    const messages = require(`../locales/${language}.json`);
    assert.equal(reading.textContent, messages.states.off);
    assert.equal(container.querySelector('[data-capability="measure_temperature"] dd').textContent, '0 °C');
    assert.equal(container.querySelector('[data-capability="measure_battery"]'), null);
    assert.equal(container.querySelectorAll('tbody tr').length, ps.points.length);
    const details = container.querySelector('details');
    details.open = true;
    events.get('srh_device')({ ...device, revision: 1, capabilities: { onoff: true, measure_temperature: 28 } });
    assert.equal(container.querySelector('[data-capability="onoff"] dd').textContent, messages.states.on);
    assert.equal(details.open, true);
    events.get('srh_device')({ ...device, revision: 2, available: false, reason: 'device.overheat',
      capabilities: { onoff: null, measure_temperature: null } });
    assert.equal(container.querySelector('[data-capability="onoff"] dd').textContent, '—');
    assert.match(container.querySelector('.device-health').textContent, new RegExp(messages.device.overheat));
  });
}

test('initial load failures remain visible when the live sensors tab is restored', async t => {
  const { document } = await settingsPage(t, { tab: 'devices', failPath: '/connections' });
  await until(() => document.getElementById('page-status').textContent !== '');
  assert.equal(document.getElementById('connections-panel').hidden, true);
  assert.equal(document.getElementById('page-status').textContent, 'Fixture load failure');
  assert.equal(document.getElementById('page-status').closest('[hidden]'), null);
});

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
  assert.equal(peerRow.cells[3].textContent, 'Uncertain (100)');
  const stateRow = [...document.querySelectorAll('tbody tr')].find(row => row.textContent.includes('1/STATE'));
  assert.equal(stateRow.cells[1].textContent, '2');
  events.get('srh_device')({ ...device, revision: 1 });
  const currentRow = [...document.querySelectorAll('tbody tr')].find(row => row.textContent.includes('1/STATE'));
  assert.equal(currentRow.cells[1].textContent, '2');
  events.get('srh_device')({ ...updated, revision: 3, available: false, reason: 'device.fault', errorCode: 1 });
  assert.equal(document.querySelector('article p').textContent,
    'TESTSRH001 · The device reports an error. Error code: 1');
  events.get('srh_device')({ ...updated, revision: 4, available: false, reason: 'device.fault', errorCode: 7 });
  assert.equal(document.querySelector('article p').textContent,
    'TESTSRH001 · The device reports an error. Error code: 7');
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

for (const model of ['HmIP-SRH', 'HmIP-SLO', 'HmIP-STHO-A', 'HmIP-SWDM-2', 'HmIP-PS-2', 'HmIP-SCI', 'HmIP-WRC6']) {
  test(`${model} pairing adds a connection then navigates to real device discovery`, async t => {
    const dom = new JSDOM(fs.readFileSync(`drivers/${model}/pair/connect.html`, 'utf8'), { runScripts: 'outside-only' });
    t.after(() => dom.window.close());
    const calls = [];
    dom.window.Homey = {
      __: translate, setTitle() {},
      async emit(name, data) {
        calls.push({ name, data });
        if (name === 'connections') return [];
        if (name === 'discover_ccus') return [discoveredCcu];
        if (name === 'save_connection') return { id: 'fixture-ccu', found: 1 };
      },
      async showView(view) { calls.push({ name: 'view', data: view }); },
    };
    vm.runInContext(fs.readFileSync(`drivers/${model}/pair/connect.js`, 'utf8'), dom.getInternalVMContext());
    const { document } = dom.window;
    await until(() => document.querySelectorAll('option').length === 1);
    document.getElementById('password').value = 'fixture-password';
    document.getElementById('find-ccus').click();
    await until(() => !document.getElementById('ccu-results').hidden);
    assert.equal(document.getElementById('restUrl').value, '');
    assert.equal(calls.some(call => call.name === 'save_connection'), false);
    assert.equal(calls.find(call => call.name === 'discover_ccus').data, undefined);
    document.getElementById('use-ccu').click();
    assert.equal(document.getElementById('restUrl').value, discoveredCcu.restUrl);
    assert.equal(document.getElementById('mqttUrl').value, discoveredCcu.mqttUrl);
    assert.equal(document.getElementById('ccuSerial').value, discoveredCcu.ccuSerial);
    assert.equal(document.getElementById('password').value, 'fixture-password');
    document.getElementById('restUrl').value = 'http://fixture:2121';
    document.getElementById('mqttUrl').value = 'mqtt://fixture:1883';
    document.getElementById('username').value = 'fixture-user';
    document.getElementById('password').value = 'fixture-password';
    document.getElementById('connection-form').dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
    await until(() => calls.some(call => call.name === 'view'));
    assert.equal(calls.find(call => call.name === 'view').data, 'list_devices');
    assert.equal(calls.find(call => call.name === 'select_connection').data, 'fixture-ccu');
    assert.equal(calls.find(call => call.name === 'save_connection').data.ccuSerial, discoveredCcu.ccuSerial);
    assert.equal(document.getElementById('password').value, '');
  });
}

for (const model of ['HmIP-SRH', 'HmIP-SLO', 'HmIP-STHO-A', 'HmIP-SWDM-2', 'HmIP-PS-2', 'HmIP-SCI', 'HmIP-WRC6']) {
  test(`${model} pairing fills saved connection details on load and selection and reuses credentials without saving again`, async t => {
    const saved = [
      { id: 'saved-ccu', name: 'Saved CCU', ccuSerial: 'TESTCCU001', restUrl: 'https://saved.local:9443/jack',
        mqttUrl: 'mqtts://external.local:9883', username: 'fixture-user', ca: 'fixture-ca', hasPassword: true },
      { id: 'other-ccu', name: 'Other CCU', restUrl: 'http://other.local:2121',
        mqttUrl: 'mqtt://other.local:1883', hasPassword: false },
    ];
    const dom = new JSDOM(fs.readFileSync(`drivers/${model}/pair/connect.html`, 'utf8'), { runScripts: 'outside-only' });
    t.after(() => dom.window.close());
    const calls = [];
    dom.window.Homey = {
      __: translate, setTitle() {},
      async emit(name, data) {
        calls.push({ name, data });
        if (name === 'connections') return saved;
        if (name !== 'select_connection') throw new Error('Unexpected connection save or discovery');
      },
      async showView(view) { calls.push({ name: 'view', data: view }); },
    };
    vm.runInContext(fs.readFileSync(`drivers/${model}/pair/connect.js`, 'utf8'), dom.getInternalVMContext());
    const { document } = dom.window;
    const select = document.getElementById('connection');
    assert.equal(document.getElementById('continue').disabled, true);
    await until(() => select.options.length === 3 && !select.disabled);
    const checkSaved = config => {
      assert.equal(select.value, config.id);
      assert.equal(document.getElementById('new-connection').hidden, false);
      assert.equal(document.getElementById('new-connection').disabled, false);
      for (const key of ['name', 'restUrl', 'mqttUrl', 'username', 'ca', 'ccuSerial']) {
        assert.equal(document.getElementById(key).value, config[key] || '');
        assert.equal(document.getElementById(key).readOnly, true);
      }
      assert.equal(document.getElementById('password').value, '');
      assert.equal(document.getElementById('password').readOnly, true);
      assert.equal(document.getElementById('password').placeholder,
        translate(config.hasPassword ? 'setup.saved_password' : 'setup.no_saved_password'));
      assert.equal(document.getElementById('saved-connection-hint').hidden, false);
      assert.equal(document.getElementById('saved-connection-hint').textContent, translate('setup.saved_connection_hint'));
      assert.equal(document.getElementById('connection-discovery').hidden, true);
    };
    checkSaved(saved[0]);
    select.value = '';
    select.dispatchEvent(new dom.window.Event('change'));
    for (const key of ['name', 'restUrl', 'mqttUrl', 'username', 'password', 'ca']) {
      assert.equal(document.getElementById(key).value, '');
      assert.equal(document.getElementById(key).readOnly, false);
    }
    assert.equal(document.getElementById('password').placeholder, '');
    assert.equal(document.getElementById('ccuSerial').readOnly, true);
    assert.equal(document.getElementById('connection-discovery').hidden, false);
    assert.equal(document.getElementById('saved-connection-hint').hidden, true);
    document.getElementById('password').value = 'temporary-fixture-secret';
    select.value = saved[1].id;
    select.dispatchEvent(new dom.window.Event('change'));
    checkSaved(saved[1]);
    select.value = saved[0].id;
    select.dispatchEvent(new dom.window.Event('change'));
    checkSaved(saved[0]);
    document.getElementById('connection-form').dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
    await until(() => calls.some(call => call.name === 'view'));
    assert.deepEqual(calls.map(call => call.name), ['connections', 'select_connection', 'view']);
    assert.equal(calls.find(call => call.name === 'select_connection').data, saved[0].id);
    assert.equal(calls.find(call => call.name === 'view').data, 'list_devices');
    assert.equal(JSON.stringify(calls).includes('temporary-fixture-secret'), false);
  });
}

test('pairing ignores pending discovery results after switching back to a saved connection', async t => {
  const dom = new JSDOM(fs.readFileSync('drivers/HmIP-SRH/pair/connect.html', 'utf8'), { runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const saved = { id: 'saved-ccu', name: 'Saved CCU', restUrl: 'https://saved.local:2122',
    mqttUrl: 'mqtts://saved.local:8883', hasPassword: true };
  let release;
  dom.window.Homey = {
    __: translate, setTitle() {},
    async emit(name) {
      if (name === 'connections') return [saved];
      return new Promise(resolve => { release = resolve; });
    },
  };
  vm.runInContext(fs.readFileSync('drivers/HmIP-SRH/pair/connect.js', 'utf8'), dom.getInternalVMContext());
  const { document } = dom.window;
  const select = document.getElementById('connection');
  await until(() => !select.disabled);
  select.value = '';
  select.dispatchEvent(new dom.window.Event('change'));
  document.getElementById('find-ccus').click();
  select.value = saved.id;
  select.dispatchEvent(new dom.window.Event('change'));
  release([discoveredCcu]);
  await until(() => !select.disabled);
  assert.equal(document.getElementById('restUrl').value, saved.restUrl);
  assert.equal(document.getElementById('mqttUrl').value, saved.mqttUrl);
  assert.equal(document.getElementById('ccu-results').hidden, true);
  assert.equal(document.getElementById('saved-connection-hint').hidden, false);
});

test('settings rediscovery fills a draft, preserves credentials and connection identity, and saves only on submission', async t => {
  const dom = new JSDOM(fs.readFileSync('settings/index.html', 'utf8'), { runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const { document } = dom.window;
  const requests = [];
  const config = { id: 'fixture-ccu', name: 'My CCU', ccuSerial: discoveredCcu.ccuSerial,
    restUrl: 'https://old.local:9443/jack', mqttUrl: 'mqtts://external.local:9883',
    username: 'fixture-user', ca: 'fixture-ca', hasPassword: true };
  const suggestion = { ...discoveredCcu, restUrl: 'https://192.0.2.10:9443/jack', mqttUrl: config.mqttUrl };
  let release;
  const homey = {
    __: translate, ready() {}, on() {}, confirm() {},
    api(method, path, body, callback) {
      requests.push({ method, path, body });
      if (path === '/discovery') { release = value => callback(null, value); }
      else if (method === 'POST') { Object.assign(config, body); callback(null, { id: config.id, found: 4 }); }
      else callback(null, path === '/connections' ? [config] : []);
    },
  };
  vm.runInContext(fs.readFileSync('settings/settings.js', 'utf8'), dom.getInternalVMContext());
  dom.window.onHomeyReady(homey);
  await until(() => document.getElementById('connection').options.length === 2);
  const select = document.getElementById('connection');
  select.value = config.id;
  select.dispatchEvent(new dom.window.Event('change'));
  assert.equal(document.getElementById('find-ccus').textContent, translate('setup.rediscover_ccu'));
  document.getElementById('password').value = 'new-fixture-secret';
  document.getElementById('name').value = 'My edited name';
  document.getElementById('find-ccus').click();
  assert.equal(document.getElementById('save').disabled, true);
  assert.equal(select.disabled, true);
  assert.deepEqual(JSON.parse(JSON.stringify(requests.at(-1).body)), { connectionId: config.id });
  release([suggestion]);
  await until(() => !document.getElementById('ccu-results').hidden);
  assert.equal(document.getElementById('restUrl').value, config.restUrl);
  document.getElementById('use-ccu').click();
  assert.equal(document.getElementById('restUrl').value, suggestion.restUrl);
  assert.equal(document.getElementById('mqttUrl').value, config.mqttUrl);
  assert.equal(document.getElementById('username').value, 'fixture-user');
  assert.equal(document.getElementById('ca').value, 'fixture-ca');
  assert.equal(document.getElementById('password').value, 'new-fixture-secret');
  assert.equal(document.getElementById('name').value, 'My edited name');
  assert.equal(requests.some(request => request.method === 'POST' && request.path === '/connections'), false);
  document.getElementById('connection-form').dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
  await until(() => !document.getElementById('save').disabled);
  const saved = requests.find(request => request.method === 'POST' && request.path === '/connections');
  assert.equal(saved.body.id, 'fixture-ccu');
  assert.equal(saved.body.ccuSerial, discoveredCcu.ccuSerial);
  assert.equal(saved.body.restUrl, suggestion.restUrl);
  assert.equal(saved.body.password, 'new-fixture-secret');
  assert.equal(document.getElementById('connection').value, 'fixture-ccu');
});

test('pairing discovery handles empty results, errors and retry while preserving manual fields', async t => {
  const dom = new JSDOM(fs.readFileSync('drivers/HmIP-SRH/pair/connect.html', 'utf8'), { runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  let attempt = 0;
  dom.window.Homey = {
    __: translate, setTitle() {}, async showView() {},
    async emit(name) {
      if (name === 'connections') return [];
      if (++attempt === 1) return [];
      if (attempt === 2) throw new Error('Fixture discovery failure');
      return [discoveredCcu];
    },
  };
  vm.runInContext(fs.readFileSync('drivers/HmIP-SRH/pair/connect.js', 'utf8'), dom.getInternalVMContext());
  const { document } = dom.window;
  await until(() => document.getElementById('connection').options.length === 1);
  document.getElementById('restUrl').value = 'https://manual.local:2122';
  const find = document.getElementById('find-ccus');
  for (const message of [translate('setup.ccus_empty'), 'Fixture discovery failure']) {
    find.click();
    await until(() => !find.disabled);
    assert.equal(document.getElementById('status').textContent, message);
    assert.equal(document.getElementById('ccu-results').hidden, true);
    assert.equal(document.getElementById('restUrl').value, 'https://manual.local:2122');
    assert.equal(document.getElementById('continue').disabled, false);
  }
  find.click();
  await until(() => !find.disabled);
  assert.equal(document.getElementById('ccu-results').hidden, false);
});

test('settings discards discovery results after changing connections and supports legacy connections without a CCU serial', async t => {
  const dom = new JSDOM(fs.readFileSync('settings/index.html', 'utf8'), { runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const { document } = dom.window;
  let release;
  const homey = {
    __: translate, ready() {}, on() {}, confirm() {},
    api(method, path, body, callback) {
      if (path === '/discovery') release = value => callback(null, value);
      else callback(null, path === '/connections' ? [{ id: 'legacy', name: 'Legacy CCU',
        restUrl: 'https://old.local:2122', mqttUrl: 'mqtts://old.local:8883' }] : []);
    },
  };
  vm.runInContext(fs.readFileSync('settings/settings.js', 'utf8'), dom.getInternalVMContext());
  dom.window.onHomeyReady(homey);
  const select = document.getElementById('connection');
  await until(() => select.options.length === 2);
  select.value = 'legacy';
  select.dispatchEvent(new dom.window.Event('change'));
  assert.equal(document.getElementById('ccuSerial').value, '');
  document.getElementById('find-ccus').click();
  // Simulate changing the view while the asynchronous request is still in flight.
  select.value = '';
  select.dispatchEvent(new dom.window.Event('change'));
  release([discoveredCcu]);
  await until(() => !select.disabled);
  assert.equal(document.getElementById('ccu-results').hidden, true);
  assert.equal(document.getElementById('restUrl').value, '');
  select.value = 'legacy';
  select.dispatchEvent(new dom.window.Event('change'));
  document.getElementById('find-ccus').click();
  release([discoveredCcu]);
  await until(() => !select.disabled);
  document.getElementById('use-ccu').click();
  assert.equal(select.value, 'legacy');
  assert.equal(document.getElementById('ccuSerial').value, discoveredCcu.ccuSerial);
});

test('settings display all seven models and contact transitions and update or remove each device independently', async t => {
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
    { id: 'plug', model: 'HmIP-PS-2', serial: ps.serial, name: 'Plug', available: true,
      capabilities: { onoff: false, measure_temperature: 27.5 },
      datapoints: ps.points.map(point => ({ ...point, pv: ps.values[point.topic], current: true })) },
    { id: 'interface', model: 'HmIP-SCI', serial: sci.serial, name: 'Wired contact', available: true,
      capabilities: { alarm_contact: false, alarm_tamper: true },
      datapoints: sci.points.map(point => ({ ...point, pv: sci.values[point.topic], current: true })) },
    { id: 'remote', model: 'HmIP-WRC6', serial: wrc6.serial, name: 'Wall remote', available: true,
      capabilities: { measure_battery: 80, measure_voltage: 2.85, measure_signal_strength: -63 },
      datapoints: wrc6.points.map(point => ({ ...point, pv: wrc6.values[point.topic], current: true })) },
  ];
  const homey = {
    __: translate, ready() {}, on: (name, callback) => events.set(name, callback),
    api(method, path, body, callback) { callback(null, path === '/devices' ? devices : []); },
    confirm() {},
  };
  vm.runInContext(fs.readFileSync('settings/settings.js', 'utf8'), dom.getInternalVMContext());
  dom.window.onHomeyReady(homey);
  const { document } = dom.window;
  await until(() => document.querySelectorAll('article').length === 7);
  assert.equal(document.querySelectorAll('[data-id="remote"] tbody tr').length, wrc6.points.length);
  events.get('srh_removed')('remote');
  assert.equal(document.querySelectorAll('article').length, 6);
  const contactInterface = document.querySelector('[data-id="interface"]');
  assert.equal(contactInterface.querySelectorAll('tbody tr').length, sci.points.length);
  assert.equal(contactInterface.querySelector('[data-capability="alarm_contact"] dd').textContent, 'Closed');
  assert.equal(contactInterface.querySelector('[data-capability="alarm_tamper"] dd').textContent, 'Alarm');
  events.get('srh_removed')('interface');
  assert.equal(document.querySelectorAll('article').length, 5);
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
  assert.equal(document.querySelectorAll('article').length, 4);
  assert.equal(document.getElementById('empty').hidden, true);
  events.get('srh_removed')('contact');
  assert.equal(document.querySelectorAll('article').length, 3);
  assert.match(climate.textContent, /-12.3/);
  events.get('srh_removed')('climate');
  assert.equal(document.querySelectorAll('article').length, 2);
  events.get('srh_removed')('handle');
  assert.equal(document.querySelectorAll('article').length, 1);
  const plug = document.querySelector('[data-id="plug"]');
  assert.equal(plug.querySelectorAll('tbody tr').length, ps.points.length);
  assert.equal(plug.querySelector('[data-capability="onoff"] dd').textContent, 'Off');
  events.get('srh_device')({ ...devices[4], revision: 1, capabilities: { onoff: true } });
  assert.equal(plug.querySelector('[data-capability="onoff"] dd').textContent, 'On');
  events.get('srh_removed')('plug');
  assert.equal(document.getElementById('empty').hidden, false);
});

for (const language of ['en', 'pl']) {
  test(`WRC6 settings show battery, voltage, signal and every button datapoint in ${language}`, async t => {
    const device = { id: 'remote', model: 'HmIP-WRC6', name: 'Wall remote', serial: wrc6.serial, available: true,
      capabilities: { measure_battery: 80, alarm_battery: false, measure_voltage: 2.85, measure_signal_strength: -63 },
      datapoints: wrc6.points.map(point => ({ ...point, pv: wrc6.values[point.topic], current: true })) };
    const { document, events } = await settingsPage(t, { devices: [device], language });
    const reading = capability => document.querySelector(`[data-capability="${capability}"] dd`);
    assert.equal(reading('measure_battery').textContent, '80 %');
    assert.equal(reading('measure_voltage').textContent, '2.85 V');
    assert.equal(reading('measure_signal_strength').textContent, '-63 dBm');
    assert.equal(document.querySelectorAll('tbody tr').length, wrc6.points.length);
    const updated = structuredClone(device);
    updated.revision = 1;
    updated.datapoints.find(point => point.channel === '6' && point.id === 'PRESS_SHORT').pv = { v: true, ts: 2000, s: 0 };
    events.get('srh_device')(updated);
    const row = [...document.querySelectorAll('tbody tr')].find(row => row.cells[0].textContent === '6/PRESS_SHORT');
    assert.equal(row.cells[1].textContent, 'true');
    assert.equal(reading('measure_battery').textContent, '80 %');
    events.get('srh_device')({ ...updated, revision: 2, available: false, reason: 'device.bridge_offline',
      capabilities: {}, datapoints: updated.datapoints.map(point => ({ ...point, current: false })) });
    assert.equal(document.querySelectorAll('tbody tr.stale').length, wrc6.points.length);
    assert.equal(reading('measure_voltage').textContent, '—');
    events.get('srh_removed')('remote');
    assert.equal(document.querySelectorAll('article').length, 0);
  });
}
