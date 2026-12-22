'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { EventEmitter } = require('node:events');
const { CcuDiscovery } = require('../lib/ccu-jack/discovery');
const { fixtures, until } = require('./helpers');
const { points, serial, values, topic } = require('./fixtures/srh');
const slo = require('./fixtures/slo');
const stho = require('./fixtures/stho');
const swdm = require('./fixtures/swdm');
const ps = require('./fixtures/ps');
const sci = require('./fixtures/sci');
const wrc6 = require('./fixtures/wrc6');

async function addWrc6(env, metadata = wrc6.points) {
  const device = new Wrc6Device(env.homey, env.driver,
    { id: `fixture-ccu:${wrc6.serial}`, serial: wrc6.serial, connectionId: 'fixture-ccu' }, { points: metadata });
  env.driver.devices = [device];
  await device.onInit();
  await until(() => device.getAvailable());
  await device.updates;
  return device;
}

class MockDevice {
  constructor(homey, driver, data, store) {
    this.homey = homey;
    this.driver = driver;
    this.data = data;
    this.store = store;
    this.capabilities = new Map();
    this.available = false;
  }
  getData() { return this.data; }
  getName() { return 'Fixture window'; }
  getStoreValue(key) { return this.store[key]; }
  getAvailable() { return this.available; }
  getCapabilityValue(key) { return this.capabilities.get(key) ?? null; }
  hasCapability(key) { return this.capabilities.has(key); }
  async addCapability(key) { this.capabilities.set(key, null); }
  async removeCapability(key) { this.capabilities.delete(key); }
  registerCapabilityListener(key, listener) {
    this.capabilityListeners ??= new Map();
    this.capabilityListeners.set(key, listener);
  }
  async setCapabilityValue(key, value) {
    await new Promise(resolve => setTimeout(resolve, 1));
    this.capabilities.set(key, value);
  }
  async setUnavailable(reason) { this.available = false; this.unavailableReason = reason; }
  async setAvailable() { this.available = true; }
  error() {}
}

class MockDriver {
  async onInit() {}
  getDevices() { return this.devices; }
  error() {}
}

const originalLoad = Module._load;
let App, Driver, Device, SloDriver, SloDevice, SthoDriver, SthoDevice, SwdmDriver, SwdmDevice, PsDriver, PsDevice, SciDriver, SciDevice, Wrc6Driver, Wrc6Device;
try {
  Module._load = function (id, ...args) {
    if (id === 'homey') return { App: class { log() {} error() {} }, Driver: MockDriver, Device: MockDevice };
    return originalLoad.call(this, id, ...args);
  };
  App = require('../app');
  Driver = require('../drivers/HmIP-SRH/driver');
  Device = require('../drivers/HmIP-SRH/device');
  SloDriver = require('../drivers/HmIP-SLO/driver');
  SloDevice = require('../drivers/HmIP-SLO/device');
  SthoDriver = require('../drivers/HmIP-STHO-A/driver');
  SthoDevice = require('../drivers/HmIP-STHO-A/device');
  SwdmDriver = require('../drivers/HmIP-SWDM-2/driver');
  SwdmDevice = require('../drivers/HmIP-SWDM-2/device');
  PsDriver = require('../drivers/HmIP-PS-2/driver');
  PsDevice = require('../drivers/HmIP-PS-2/device');
  SciDriver = require('../drivers/HmIP-SCI/driver');
  SciDevice = require('../drivers/HmIP-SCI/device');
  Wrc6Driver = require('../drivers/HmIP-WRC6/driver');
  Wrc6Device = require('../drivers/HmIP-WRC6/device');
} finally { Module._load = originalLoad; }

async function setup(t, DriverClass = Driver, fixtureOptions) {
  const fixture = await fixtures(t, fixtureOptions);
  const settings = new Map([['ccu_jack_connections', [{ ...fixture.config, id: 'fixture-ccu' }]]]);
  const listeners = new Map();
  const triggers = [];
  const events = [];
  const homey = {
    __: key => key,
    settings: { get: key => settings.get(key), set: (key, value) => settings.set(key, value) },
    api: { realtime: async (name, data) => events.push({ name, data }) },
    flow: {},
  };
  for (const method of ['getDeviceTriggerCard', 'getTriggerCard', 'getConditionCard']) {
    homey.flow[method] = id => ({
      registerRunListener: listener => listeners.set(id, listener),
      trigger: async (...args) => {
        if (id === 'HmIP-SRH-changed') {
          assert.equal(args[0].getCapabilityValue('homematic_rhs_state'), args[2].state);
          assert.equal(args[0].getAvailable(), true);
        }
        if (['HmIP-SWDM-2-changed', 'HmIP-SCI-changed'].includes(id)) {
          assert.equal(args[0].getCapabilityValue('alarm_contact'), args[1].state);
          assert.equal(args[0].getAvailable(), true);
        }
        if (id.startsWith('HmIP-SLO-')) {
          const metric = id.slice('HmIP-SLO-'.length, -'-changed'.length);
          assert.equal(args[0].getCapabilityValue(`measure_luminance.${metric}`), args[1].luminance);
          assert.equal(args[0].getAvailable(), true);
        }
        triggers.push({ id, args });
      },
    });
  }
  const app = new App();
  app.homey = homey;
  homey.app = app;
  await app.onInit();
  // Most lifecycle tests do not exercise timing. Recovery timing is tested
  // separately with a virtual clock and with real MQTT during the grace period.
  const configured = new WeakSet();
  const getConnection = app.getConnection.bind(app);
  app.getConnection = id => {
    const connection = getConnection(id);
    if (!configured.has(connection)) {
      connection.snapshotGrace = 0;
      connection.snapshotInterval = 0;
      configured.add(connection);
    }
    return connection;
  };
  const driver = new DriverClass();
  driver.homey = homey;
  driver.devices = [];
  await driver.onInit();
  t.after(() => app.onUninit());
  return { ...fixture, app, driver, homey, triggers, listeners, events };
}

test('pairing discovers only unpaired HmIP-SRH and stores metadata without credentials', async t => {
  const { driver } = await setup(t);
  const handlers = new Map();
  await driver.onPair({ setHandler: (name, handler) => handlers.set(name, handler) });
  const connections = await handlers.get('connections')();
  assert.deepEqual(connections.map(({ id, name }) => ({ id, name })), [{ id: 'fixture-ccu', name: 'Fixture CCU' }]);
  await handlers.get('select_connection')('fixture-ccu');
  const result = await handlers.get('list_devices')();
  assert.equal(result.length, 1);
  assert.equal(result[0].data.id, `fixture-ccu:${serial}`);
  assert.deepEqual(result[0].store.points, points);
  assert.equal(JSON.stringify(result).includes('password'), false);
  driver.devices = [{ getData: () => result[0].data }];
  assert.deepEqual(await handlers.get('list_devices')(), []);
});

test('pairing exposes saved connection settings without passwords and reuses stored credentials for discovery', async t => {
  const { driver, app, homey, config, requests } = await setup(t);
  const saved = { ...config, id: 'fixture-ccu', username: 'fixture-user', password: 'fixture-secret', ccuSerial: 'TESTCCU001' };
  homey.settings.set('ccu_jack_connections', [saved]);
  const handlers = new Map();
  await driver.onPair({ setHandler: (name, handler) => handlers.set(name, handler) });
  const connections = await handlers.get('connections')();
  assert.equal(connections.length, 1);
  for (const key of ['id', 'name', 'restUrl', 'mqttUrl', 'username', 'ca', 'ccuSerial']) {
    assert.equal(connections[0][key], saved[key]);
  }
  assert.equal(connections[0].hasPassword, true);
  assert.equal(Object.hasOwn(connections[0], 'password'), false);
  assert.equal(JSON.stringify(connections).includes(saved.password), false);
  await handlers.get('select_connection')(saved.id);
  const devices = await handlers.get('list_devices')();
  assert.equal(devices.length, 1);
  assert.equal(devices[0].data.connectionId, saved.id);
  assert.equal(/password|username|restUrl|mqttUrl/.test(JSON.stringify(devices)), false);
  assert.equal(requests.every(request => request.auth === `Basic ${Buffer.from('fixture-user:fixture-secret').toString('base64')}`), true);
  assert.equal(app.getConfig(saved.id), saved);
  assert.equal(app.configs().length, 1);
});

for (const [model, DriverClass, DeviceClass, fixture] of [
  ['HmIP-SRH', Driver, Device, { serial, points, topic }],
  ['HmIP-SLO', SloDriver, SloDevice, slo],
  ['HmIP-STHO-A', SthoDriver, SthoDevice, stho],
  ['HmIP-SWDM-2', SwdmDriver, SwdmDevice, swdm],
  ['HmIP-SCI', SciDriver, SciDevice, sci],
]) {
  test(`${model} pairing and reconnect skip INSTALL_TEST reads while retaining MQTT diagnostics and real UNREACH handling`, async t => {
    const env = await setup(t, DriverClass);
    const handlers = new Map();
    await env.driver.onPair({ setHandler: (name, handler) => handlers.set(name, handler) });
    await handlers.get('select_connection')('fixture-ccu');
    const [paired] = await handlers.get('list_devices')();
    const installTest = paired.store.points.find(point => point.id === 'INSTALL_TEST');
    assert.equal(installTest.operations, 7);
    const device = new DeviceClass(env.homey, env.driver, paired.data, paired.store);
    env.driver.devices = [device];
    await device.onInit();
    await until(() => device.getAvailable());
    await device.updates;
    const connection = env.app.getConnection('fixture-ccu');
    assert.equal(connection.watchers.get(fixture.serial).topics.has(installTest.topic), true);
    const diagnostic = () => device.describe().datapoints.find(point => point.id === 'INSTALL_TEST');
    assert.equal(diagnostic().pv, null);
    assert.equal(diagnostic().current, false);
    for (const [v, ts] of [[true, 2000], [false, 2001]]) {
      await env.publish(installTest.topic, { v, ts, s: 0 }, { retain: false });
      await until(() => diagnostic().pv?.ts === ts);
      await device.updates;
      assert.equal(diagnostic().pv.v, v);
      assert.equal(diagnostic().current, true);
      assert.equal(device.getAvailable(), true);
    }
    const snapshots = () => env.requests.filter(request => request.body?.readPaths?.length);
    assert.equal(snapshots().length, 1);
    const epoch = connection.epoch;
    connection.delay = 20;
    for (const client of Object.values(env.broker.clients)) client.close();
    await until(() => connection.epoch > epoch && device.connectionEpoch === connection.epoch
      && device.getAvailable() && snapshots().length === 2);
    await device.updates;
    assert.equal(diagnostic().current, false);
    assert.equal(diagnostic().pv.v, false);
    for (const request of snapshots()) {
      assert.equal(request.body.readPaths.includes(installTest.path), false);
      assert.equal(request.body.readPaths.includes(fixture.points.find(point => point.id === 'UNREACH').path), true);
      assert.deepEqual(request.body.writePVs, []);
    }
    assert.deepEqual(env.triggers, []);
    await env.publish(fixture.topic('UNREACH'), { v: true, ts: 3000, s: 0 });
    await until(() => !device.getAvailable());
    assert.equal(device.describe().reason, 'device.unreachable');
    await env.publish(fixture.topic('UNREACH'), { v: false, ts: 3001, s: 0 });
    await until(() => device.getAvailable());
    await device.updates;
    assert.deepEqual(env.triggers, []);
    await device.onDeleted();
  });
}

test('device writes are ordered before both Flow triggers; reconnect/configuration changes clean up subscriptions', async t => {
  const env = await setup(t);
  for (const [topic, pv] of Object.entries(values)) await env.publish(topic, pv);
  const device = new Device(env.homey, env.driver,
    { id: `fixture-ccu:${serial}`, serial, connectionId: 'fixture-ccu' }, { points });
  env.driver.devices = [device];
  await device.onInit();
  await until(() => device.getAvailable());
  await device.updates;
  assert.equal(device.hasCapability('measure_signal_strength.ccu'), false);
  assert.equal(device.getCapabilityValue('measure_signal_strength'), -63);
  assert.equal(device.describe().capabilities.homematic_rhs_state, '0');
  assert.deepEqual(env.triggers, []);
  for (const [v, ts] of [[2, 2000], [1, 2000], [0, 2001]]) await env.publish(topic('STATE'), { v, ts, s: 0 });
  await until(() => env.triggers.length === 6);
  const generic = env.triggers.filter(trigger => trigger.id.endsWith('-generic'));
  assert.deepEqual(generic.map(trigger => trigger.args[0].state), ['2', '1', '0']);
  assert.equal(generic[0].args[0].device, 'Fixture window');
  assert.equal(await env.listeners.get('HmIP-SRH-state-is')({ device, state: '0' }), true);
  assert.equal(await env.listeners.get('HmIP-SRH-all-same')({ state: '0' }), true);
  assert.equal(await env.listeners.get('HmIP-SRH-any-have-state')({ state: '2' }), false);
  await env.publish(topic('UNREACH'), { v: true, ts: 3000, s: 0 });
  await until(() => !device.getAvailable());
  assert.equal(await env.listeners.get('HmIP-SRH-any-is-unavailable')(), true);
  assert.equal(await env.listeners.get('HmIP-SRH-state-is')({ device, state: '0' }), false);
  assert.equal(await env.listeners.get('HmIP-SRH-all-same')({ state: '0' }), false);
  await env.app.saveConnection({ ...env.config, id: 'fixture-ccu' });
  await until(() => device.state?.value('STATE') === 0 && device.state?.value('UNREACH') === true);
  await device.updates;
  assert.equal(env.triggers.length, 6);
  await assert.rejects(env.app.deleteConnection('fixture-ccu'), /errors.in_use/);
  await device.onDeleted();
  assert.equal(env.app.devices.size, 0);
  assert.equal(env.app.connections.get('fixture-ccu').closed, true);
  await env.app.deleteConnection('fixture-ccu');
  assert.deepEqual(env.app.listConnections(), []);
});

test('app-wide handle changes evaluate all/any conditions after each of two sensors closes', async t => {
  const env = await setup(t);
  const serials = [serial, 'TESTSRH002'];
  const devices = [];
  for (const sensorSerial of serials) {
    const sensorPoints = points.map(point => ({
      ...point, path: point.path.replace(serial, sensorSerial), topic: point.topic.replace(serial, sensorSerial),
    }));
    for (const point of sensorPoints) {
      const pv = { ...values[point.topic.replace(sensorSerial, serial)], ts: 2000 };
      if (point.id === 'STATE') pv.v = 2;
      await env.publish(point.topic, pv);
    }
    devices.push(new Device(env.homey, env.driver,
      { id: `fixture-ccu:${sensorSerial}`, serial: sensorSerial, connectionId: 'fixture-ccu' }, { points: sensorPoints }));
  }
  env.driver.devices = devices;
  await Promise.all(devices.map(device => device.onInit()));
  await until(() => devices.every(device => device.getAvailable()));
  await Promise.all(devices.map(device => device.updates));
  assert.deepEqual(env.triggers, []);
  const evaluate = async state => ({
    all: await env.listeners.get('HmIP-SRH-all-same')({ state }),
    any: await env.listeners.get('HmIP-SRH-any-have-state')({ state }),
  });
  assert.deepEqual(await evaluate('2'), { all: true, any: true });
  assert.deepEqual(await evaluate('0'), { all: false, any: false });
  const evaluations = [];
  const trigger = env.driver.genericChanged.trigger;
  env.driver.genericChanged.trigger = async tokens => {
    await trigger(tokens);
    evaluations.push({ serial: tokens.device_serial, ...await evaluate('0') });
  };
  const sensorTopic = (index, id) => topic(id).replace(serial, serials[index]);
  await env.publish(sensorTopic(0, 'STATE'), { v: 0, ts: 3000, s: 0 });
  await until(() => evaluations.length === 1);
  assert.deepEqual(evaluations[0], { serial, all: false, any: true });
  await env.publish(sensorTopic(1, 'STATE'), { v: 0, ts: 3000, s: 0 });
  await until(() => evaluations.length === 2);
  assert.deepEqual(evaluations[1], { serial: serials[1], all: true, any: true });
  await env.publish(sensorTopic(1, 'STATE'), { v: 0, ts: 4000, s: 0 });
  await until(() => devices[1].state.values.get(sensorTopic(1, 'STATE'))?.ts === 4000);
  await devices[1].updates;
  assert.equal(evaluations.length, 2);
  await env.publish(sensorTopic(0, 'ERROR_CODE'), { v: 1, ts: 5000, s: 0 });
  await until(() => !devices[0].getAvailable());
  assert.deepEqual(await evaluate('0'), { all: false, any: true });
  await env.publish(sensorTopic(1, 'UNREACH'), { v: true, ts: 5000, s: 0 });
  await until(() => !devices[1].getAvailable());
  assert.deepEqual(await evaluate('0'), { all: false, any: false });
  assert.equal(await env.listeners.get('HmIP-SRH-any-is-unavailable')(), true);
  assert.equal(evaluations.length, 2);
  await Promise.all(devices.map(device => device.onDeleted()));
});

test('existing devices remove the CCU signal capability and do not restore it after reconnecting', async t => {
  const env = await setup(t);
  const device = new Device(env.homey, env.driver,
    { id: `fixture-ccu:${serial}`, serial, connectionId: 'fixture-ccu' }, { points });
  device.capabilities.set('measure_signal_strength.ccu', -67);
  await device.onInit();
  await until(() => device.getAvailable());
  await device.updates;
  assert.equal(device.hasCapability('measure_signal_strength.ccu'), false);
  assert.equal(device.getCapabilityValue('measure_signal_strength'), -63);
  await env.publish(topic('RSSI_PEER'), { v: 0, ts: 2000, s: 100 });
  await device.restartConnection();
  await until(() => device.getAvailable());
  await device.updates;
  assert.equal(device.hasCapability('measure_signal_strength.ccu'), false);
  assert.equal(device.getCapabilityValue('measure_signal_strength'), -63);
  await device.onDeleted();
});

for (const [language, prefix] of [
  ['pl', 'Urządzenie zgłasza błąd. Kod błędu: '],
  ['en', 'The device reports an error. Error code: '],
]) {
  test(`device fault messages show the current validated error code in ${language}`, async t => {
    const env = await setup(t);
    const locale = require(`../locales/${language}.json`);
    env.homey.__ = (key, params = {}) => {
      const message = key.split('.').reduce((value, part) => value?.[part], locale) || key;
      return message.replace(/__(\w+)__/g, (match, name) => params[name] ?? match);
    };
    await env.publish(topic('ERROR_CODE'), { v: 1, ts: 2000, s: 0 });
    const device = new Device(env.homey, env.driver,
      { id: `fixture-ccu:${serial}`, serial, connectionId: 'fixture-ccu' }, { points });
    await device.onInit();
    await until(() => device.unavailableReason === `${prefix}1`);
    assert.equal(device.getAvailable(), false);
    assert.equal(device.describe().reason, 'device.fault');
    assert.equal(device.describe().errorCode, 1);
    await env.publish(topic('ERROR_CODE'), { v: 7, ts: 3000, s: 0 });
    await until(() => device.unavailableReason === `${prefix}7`);
    assert.equal(device.describe().errorCode, 7);
    await env.publish(topic('ERROR_CODE'), { v: 7, ts: 3001, s: 100 });
    await until(() => device.unavailableReason === locale.device.state_missing);
    assert.equal(device.describe().errorCode, null);
    await env.publish(topic('ERROR_CODE'), { v: 7, ts: 4000, s: 0 });
    await until(() => device.unavailableReason === `${prefix}7`);
    await env.publish(topic('UNREACH'), { v: true, ts: 5000, s: 0 });
    await until(() => device.unavailableReason === locale.device.unreachable);
    await env.publish(topic('UNREACH'), { v: false, ts: 6000, s: 0 });
    await until(() => device.unavailableReason === `${prefix}7`);
    await env.publish(topic('ERROR_CODE'), { v: 0, ts: 5000, s: 0 });
    await until(() => device.getAvailable());
    assert.equal(device.describe().reason, null);
    assert.equal(device.describe().errorCode, 0);
    assert.deepEqual(env.triggers, []);
    await device.onDeleted();
  });
}

test('aggregate conditions return false with no windows and state dropdown matching returns a Boolean', async t => {
  const { listeners } = await setup(t);
  assert.equal(await listeners.get('HmIP-SRH-all-same')({ state: '0' }), false);
  assert.equal(await listeners.get('HmIP-SRH-any-have-state')({ state: '0' }), false);
  assert.equal(await listeners.get('HmIP-SRH-any-is-unavailable')(), false);
  assert.equal(await listeners.get('HmIP-SRH-changed')({ state: '2' }, { state: '2' }), true);
  assert.equal(await listeners.get('HmIP-SRH-changed')({ state: '1' }, { state: '2' }), false);
});

test('connection editing never returns stored passwords and preserves them unless explicitly cleared', async t => {
  const { app, config } = await setup(t);
  await app.saveConnection({ ...config, username: 'fixture-user', id: 'fixture-ccu', password: 'fixture-secret' });
  assert.equal(app.listConnections()[0].hasPassword, true);
  assert.equal(Object.hasOwn(app.listConnections()[0], 'password'), false);
  await app.saveConnection({ ...config, username: 'fixture-user', id: 'fixture-ccu', password: '' });
  assert.equal(app.getConfig('fixture-ccu').password, 'fixture-secret');
  await app.saveConnection({ ...config, id: 'fixture-ccu', clearPassword: true });
  assert.equal(app.getConfig('fixture-ccu').password, '');
});

test('connection recovery delay defaults, persists across partial edits and rejects invalid values before probing', async t => {
  const { app, config, requests } = await setup(t);
  await app.saveConnection({ ...config, id: 'fixture-ccu' });
  assert.equal(app.getConfig('fixture-ccu').recoveryDelay, 120);
  await app.saveConnection({ ...config, id: 'fixture-ccu', recoveryDelay: 0 });
  await app.saveConnection({ ...config, id: 'fixture-ccu', name: 'Renamed' });
  assert.equal(app.listConnections()[0].recoveryDelay, 0);
  assert.equal(App.prototype.getConnection.call(app, 'fixture-ccu').snapshotGrace, 0);
  const before = requests.length;
  for (const recoveryDelay of [-1, 3601, 1.5, '120', '', null, true]) {
    await assert.rejects(app.saveConnection({ ...config, id: 'fixture-ccu', recoveryDelay }), /errors.recovery_delay/);
  }
  assert.equal(requests.length, before);
  assert.equal(app.getConfig('fixture-ccu').recoveryDelay, 0);
});

test('sync API skips recovery and refreshes devices without Flow events or saving drafts', async t => {
  const env = await setup(t);
  const api = require('../api');
  const params = { id: 'fixture-ccu' };
  const config = structuredClone(env.app.getConfig(params.id));
  await assert.rejects(api.syncConnection({ homey: env.homey, params }), /errors.sync_offline/);
  await assert.rejects(api.syncConnection({ homey: env.homey, params: { id: 'missing' } }), /errors.connection_missing/);
  assert.equal(env.requests.length, 0);
  const connection = env.app.getConnection(params.id);
  connection.snapshotGrace = 120000;
  const device = new Device(env.homey, env.driver,
    { id: `${params.id}:${serial}`, serial, connectionId: params.id }, { points });
  env.driver.devices = [device];
  await device.onInit();
  await until(() => connection.connected && connection.snapshotWait);
  assert.equal(device.getAvailable(), false);
  assert.equal(env.requests.length, 0);
  assert.deepEqual(await api.syncConnection({ homey: env.homey, params }), { count: 1 });
  await until(() => device.getAvailable() && !connection.manualSync);
  await device.updates;
  assert.equal(device.getCapabilityValue('homematic_rhs_state'), '0');
  assert.equal(env.triggers.length, 0);
  assert.equal(env.requests.filter(request => request.body?.readPaths?.length).length, 1);
  assert.deepEqual(await api.syncConnection({ homey: env.homey, params }), { count: 1 });
  await until(() => !connection.manualSync);
  await device.updates;
  assert.equal(env.requests.filter(request => request.body?.readPaths?.length).length, 2);
  assert.equal(env.triggers.length, 0);
  assert.deepEqual(env.app.getConfig(params.id), config);
  connection.close();
  await assert.rejects(api.syncConnection({ homey: env.homey, params }), /errors.sync_offline/);
  assert.equal(env.requests.length, 2);
});

test('CCU discovery routes expose suggestions without credentials or connection changes and filter saved serials', async t => {
  const { app, driver, config, requests } = await setup(t);
  const api = require('../api');
  const ccus = [
    { type: 'eQ3-HmIP-CCU3-App', serial: 'TESTCCU001', address: '192.0.2.10' },
    { type: 'eQ3-HmIP-CCU3-App', serial: 'TESTCCU002', address: '192.0.2.20' },
  ];
  let scans = 0;
  app.discovery.scan = async () => { scans++; return ccus; };
  const handlers = new Map();
  await driver.onPair({ setHandler: (name, handler) => handlers.set(name, handler) });
  const before = structuredClone(app.configs());
  const paired = await handlers.get('discover_ccus')();
  assert.equal(paired.length, 2);
  assert.equal(paired[0].restUrl, 'https://192.0.2.10:2122');
  assert.deepEqual(app.configs(), before);
  assert.equal(requests.length, 0);
  await app.saveConnection({ ...config, id: 'fixture-ccu', ccuSerial: 'TESTCCU001',
    username: 'fixture-user', password: 'fixture-secret' });
  const saved = app.getConfig('fixture-ccu');
  const requestCount = requests.length;
  const suggestions = await api.discoverCcus({ homey: app.homey, body: { connectionId: 'fixture-ccu' } });
  assert.equal(suggestions.length, 1);
  assert.equal(suggestions[0].ccuSerial, 'TESTCCU001');
  assert.equal(new URL(suggestions[0].restUrl).port, new URL(config.restUrl).port);
  assert.equal(Object.hasOwn(suggestions[0], 'password'), false);
  assert.equal(Object.hasOwn(suggestions[0], 'username'), false);
  assert.equal(requests.length, requestCount);
  assert.equal(app.getConfig('fixture-ccu'), saved);
  const scanCount = scans;
  await assert.rejects(api.discoverCcus({ homey: app.homey, body: { connectionId: 1 } }), /errors.config/);
  await assert.rejects(app.discoverCcus('missing'), /errors.connection_missing/);
  assert.equal(scans, scanCount);
  ccus[0].serial = 'ANOTHERCCU';
  assert.deepEqual(await app.discoverCcus('fixture-ccu'), []);
  app.discovery.scan = async () => { throw new Error('errors.discovery'); };
  await assert.rejects(handlers.get('discover_ccus')(), /errors.discovery/);
  await assert.rejects(api.discoverCcus({ homey: app.homey }), /errors.discovery/);
});

test('rediscovery rejects conflicting serials and connection validation preserves identity and secrets', async t => {
  const { app, config } = await setup(t);
  const ccu = { type: 'eQ3-HmIP-CCU3-App', serial: 'TESTCCU001', address: '192.0.2.10' };
  app.discovery.scan = async () => [ccu, { ...ccu, address: '192.0.2.11' }];
  await assert.rejects(app.discoverCcus(), /errors.discovery_ambiguous/);
  await app.saveConnection({ ...config, id: 'fixture-ccu', ccuSerial: ccu.serial,
    username: 'fixture-user', password: 'fixture-secret' });
  await assert.rejects(app.discoverCcus('fixture-ccu'), /errors.discovery_ambiguous/);
  const saved = app.getConfig('fixture-ccu');
  await assert.rejects(app.saveConnection({ ...config, username: 'fixture-user', id: 'fixture-ccu',
    ccuSerial: 'OTHERCCU' }), /errors.ccu_mismatch/);
  await assert.rejects(app.saveConnection({ ...config, username: 'fixture-user', id: 'fixture-ccu',
    restUrl: 'http://127.0.0.1:1' }), /errors.http/);
  assert.equal(app.getConfig('fixture-ccu'), saved);
  await app.saveConnection({ ...config, id: 'fixture-ccu', password: '', username: 'fixture-user' });
  assert.equal(app.getConfig('fixture-ccu').ccuSerial, ccu.serial);
  assert.equal(app.getConfig('fixture-ccu').password, 'fixture-secret');
  assert.equal(app.getConfig('fixture-ccu').id, 'fixture-ccu');
});

test('app shutdown cancels in-flight discovery requests and closes the shared socket', async t => {
  const { app } = await setup(t);
  const socket = new EventEmitter();
  socket.bind = (port, address, callback) => callback();
  socket.setBroadcast = () => {};
  socket.send = (message, port, address, callback) => callback();
  socket.close = callback => { socket.closed = true; callback(); };
  app.discovery.close();
  app.discovery = new CcuDiscovery({ createSocket: () => socket });
  const pending = assert.rejects(app.discoverCcus(), /errors.discovery/);
  await app.onUninit();
  await pending;
  assert.equal(socket.closed, true);
  assert.equal(app.discovery.active, null);
  await assert.rejects(app.discoverCcus(), /errors.discovery/);
});

test('deleting during a pending capability write cannot trigger Flows or restart an orphan client', async t => {
  const env = await setup(t);
  for (const [topic, pv] of Object.entries(values)) await env.publish(topic, pv);
  const device = new Device(env.homey, env.driver,
    { id: `fixture-ccu:${serial}`, serial, connectionId: 'fixture-ccu' }, { points });
  env.driver.devices = [device];
  await device.onInit();
  await until(() => device.getAvailable());
  await device.updates;
  let release;
  const write = device.setCapabilityValue.bind(device);
  device.setCapabilityValue = async (capability, value) => {
    if (capability === 'homematic_rhs_state') await new Promise(resolve => { release = resolve; });
    await write(capability, value);
  };
  await env.publish(topic('STATE'), { v: 2, ts: 2000, s: 0 });
  await until(() => release);
  const deletion = device.onDeleted();
  release();
  await deletion;
  await device.restartConnection();
  assert.deepEqual(env.triggers, []);
  assert.equal(env.app.devices.size, 0);
  assert.equal(env.app.connections.get('fixture-ccu').closed, true);
});

test('SLO pairing selects only unpaired light sensors, requires all four measurements and stores no credentials', async t => {
  const { driver, requests } = await setup(t, SloDriver);
  const handlers = new Map();
  await driver.onPair({ setHandler: (name, handler) => handlers.set(name, handler) });
  await assert.rejects(handlers.get('list_devices')(), /errors.connection_missing/);
  assert.deepEqual((await handlers.get('connections')()).map(({ id, name }) => ({ id, name })),
    [{ id: 'fixture-ccu', name: 'Fixture CCU' }]);
  await handlers.get('select_connection')('fixture-ccu');
  const result = await handlers.get('list_devices')();
  assert.equal(result.length, 1);
  assert.equal(result[0].name, 'Test light sensor');
  assert.deepEqual(result[0].data,
    { id: `fixture-ccu:${slo.serial}`, connectionId: 'fixture-ccu', serial: slo.serial });
  assert.deepEqual(result[0].store.points, slo.points);
  assert.equal(requests.some(request => request.url.includes(serial)), false);
  assert.equal(/password|username|mqttUrl|restUrl/.test(JSON.stringify(result)), false);
  driver.devices = [{ getData: () => result[0].data }];
  assert.deepEqual(await handlers.get('list_devices')(), []);

  const incomplete = await setup(t, SloDriver, { handler: (req, res) => {
    const mask = new URL(req.url, 'http://fixture').searchParams.get('~path');
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(mask === '/device/*'
      ? [{ '~path': `/device/${slo.serial}`, type: 'HmIP-SLO' }]
      : slo.metadata.filter(point => point.id !== 'HIGHEST_ILLUMINATION')));
  } });
  const otherHandlers = new Map();
  await incomplete.driver.onPair({ setHandler: (name, handler) => otherHandlers.set(name, handler) });
  await otherHandlers.get('select_connection')('fixture-ccu');
  assert.deepEqual(await otherHandlers.get('list_devices')(), []);
});

async function addSlo(env) {
  const device = new SloDevice(env.homey, env.driver,
    { id: `fixture-ccu:${slo.serial}`, serial: slo.serial, connectionId: 'fixture-ccu' }, { points: slo.points });
  env.driver.devices = [device];
  await device.onInit();
  await until(() => device.getAvailable());
  await device.updates;
  return device;
}

test('SLO MQTT updates all four capabilities before their Flow cards; duplicates, invalid readings and recovery do not trigger', async t => {
  const env = await setup(t, SloDriver);
  for (const [topic, pv] of Object.entries(slo.values)) await env.publish(topic, pv);
  const device = await addSlo(env);
  assert.deepEqual(env.triggers, []);
  assert.equal(device.getCapabilityValue('measure_luminance.current'), 0);
  assert.equal(device.getCapabilityValue('measure_battery'), 80);
  assert.equal(device.describe().model, 'HmIP-SLO');
  assert.equal(device.describe().capabilities['measure_luminance.current'], 0);
  assert.equal(device.describe().datapoints.length, slo.points.length);
  for (const [id, metric] of Object.entries(require('../drivers/HmIP-SLO/state').ILLUMINATION)) {
    await env.publish(slo.topic(id), { v: 300.5, ts: 2000, s: 0 });
    await until(() => env.triggers.some(trigger => trigger.id === `HmIP-SLO-${metric}-changed`));
    await env.publish(slo.topic(id), { v: 300.5, ts: 2001, s: 0 });
  }
  await until(() => device.state.value('HIGHEST_ILLUMINATION') === 300.5);
  await device.updates;
  assert.equal(env.triggers.length, 4);
  await env.publish(slo.topic('CURRENT_ILLUMINATION'), { v: 'bad', ts: 3000, s: 0 });
  await until(() => device.getCapabilityValue('measure_luminance.current') === null);
  assert.equal(device.describe().capabilities['measure_luminance.current'], null);
  assert.equal(device.getAvailable(), true);
  await env.publish(slo.topic('CURRENT_ILLUMINATION'), { v: 400, ts: 3001, s: 0 });
  await until(() => device.getCapabilityValue('measure_luminance.current') === 400);
  assert.equal(env.triggers.length, 4);
  await env.publish(slo.topic('CURRENT_ILLUMINATION_STATUS'), { v: 2, ts: 4000, s: 0 });
  await until(() => device.getCapabilityValue('measure_luminance.current') === null);
  await env.publish(slo.topic('CURRENT_ILLUMINATION_STATUS'), { v: 0, ts: 4001, s: 0 });
  await until(() => device.getCapabilityValue('measure_luminance.current') === 400);
  assert.equal(env.triggers.length, 4);
  await env.publish(slo.topic('UNREACH'), { v: true, ts: 5000, s: 0 });
  await until(() => !device.getAvailable());
  assert.equal(device.describe().reason, 'device.unreachable');
  await env.publish(slo.topic('CURRENT_ILLUMINATION'), { v: 500, ts: 5000, s: 0 });
  await until(() => device.getCapabilityValue('measure_luminance.current') === 500);
  assert.equal(env.triggers.length, 4);
  await env.publish(slo.topic('ERROR_CODE'), { v: 7, ts: 5000, s: 0 });
  await env.publish(slo.topic('UNREACH'), { v: false, ts: 5001, s: 0 });
  await until(() => device.describe().reason === 'device.fault');
  assert.equal(device.describe().errorCode, 7);
  await env.publish(slo.topic('ERROR_CODE'), { v: 0, ts: 5001, s: 0 });
  await until(() => device.getAvailable());
  assert.equal(env.triggers.length, 4);
  assert.ok(env.events.some(event => event.name === 'srh_device' && event.data.model === 'HmIP-SLO'));
  await device.onDeleted();
  assert.ok(env.events.some(event => event.name === 'srh_removed' && event.data === device.getData().id));
});

test('SLO reconnects after a real broker outage without replaying changes and shares the client with SRH', async t => {
  const env = await setup(t, SloDriver);
  for (const [topic, pv] of Object.entries({ ...values, ...slo.values })) await env.publish(topic, pv);
  const light = await addSlo(env);
  const handleDriver = new Driver();
  handleDriver.homey = env.homey;
  handleDriver.devices = [];
  await handleDriver.onInit();
  const handle = new Device(env.homey, handleDriver,
    { id: `fixture-ccu:${serial}`, serial, connectionId: 'fixture-ccu' }, { points });
  handleDriver.devices = [handle];
  await handle.onInit();
  await until(() => handle.getAvailable());
  const connection = env.app.connections.get('fixture-ccu');
  assert.equal(connection.watchers.size, 2);
  assert.equal(Object.keys(env.broker.clients).length, 1);
  connection.retryMin = connection.delay = 30;
  connection.retryMax = 60;
  for (const client of Object.values(env.broker.clients)) client.close();
  await until(() => !light.getAvailable() && !handle.getAvailable());
  assert.equal(light.describe().reason, 'device.bridge_offline');
  assert.equal(light.describe().datapoints.every(point => !point.current), true);
  await env.publish(slo.topic('CURRENT_ILLUMINATION'), { v: 1000, ts: 3000, s: 0 });
  await until(() => light.getAvailable() && handle.getAvailable()
    && light.getCapabilityValue('measure_luminance.current') === 1000);
  await Promise.all([light.updates, handle.updates]);
  assert.deepEqual(env.triggers, []);
  await env.publish(slo.topic('CURRENT_ILLUMINATION'), { v: 1001, ts: 4000, s: 0 });
  await until(() => env.triggers.length === 1);
  assert.equal(env.triggers[0].id, 'HmIP-SLO-current-changed');
  await light.onDeleted();
  assert.equal(connection.closed, false);
  assert.equal(connection.watchers.size, 1);
  await env.publish(topic('STATE'), { v: 2, ts: 5000, s: 0 });
  await until(() => env.triggers.length === 3);
  await handle.onDeleted();
  assert.equal(connection.closed, true);
  assert.equal(connection.retryTimer, null);
});

test('SLO connection edits, rename and shutdown preserve identity, publish diagnostics and dispose of clients', async t => {
  const env = await setup(t, SloDriver);
  const device = await addSlo(env);
  const data = { ...device.getData() };
  await env.app.saveConnection({ ...env.config, id: 'fixture-ccu' });
  await until(() => device.getAvailable());
  await device.updates;
  assert.deepEqual(device.getData(), data);
  assert.deepEqual(env.triggers, []);
  const events = env.events.length;
  await device.onRenamed();
  assert.equal(env.events.length, events + 1);
  await assert.rejects(env.app.deleteConnection('fixture-ccu'), /errors.in_use/);
  const connection = env.app.connections.get('fixture-ccu');
  await device.onUninit();
  assert.equal(env.app.devices.size, 0);
  assert.equal(connection.closed, true);
  assert.equal(connection.watchers.size, 0);
  await env.app.deleteConnection('fixture-ccu');
});

test('deleting SLO during a pending measurement write cannot trigger a Flow or restart its connection', async t => {
  const env = await setup(t, SloDriver);
  const device = await addSlo(env);
  let release;
  const write = device.setCapabilityValue.bind(device);
  device.setCapabilityValue = async (capability, value) => {
    if (capability === 'measure_luminance.current') await new Promise(resolve => { release = resolve; });
    await write(capability, value);
  };
  await env.publish(slo.topic('CURRENT_ILLUMINATION'), { v: 2, ts: 2000, s: 0 });
  await until(() => release);
  const deletion = device.onDeleted();
  release();
  await deletion;
  await device.restartConnection();
  assert.deepEqual(env.triggers, []);
  assert.equal(env.app.devices.size, 0);
  assert.equal(env.app.connections.get('fixture-ccu').closed, true);
});

test('STHO pairing filters models and existing pairings, requires both measurements and stores no credentials', async t => {
  const { driver, requests } = await setup(t, SthoDriver);
  const handlers = new Map();
  await driver.onPair({ setHandler: (name, handler) => handlers.set(name, handler) });
  await assert.rejects(handlers.get('list_devices')(), /errors.connection_missing/);
  assert.deepEqual((await handlers.get('connections')()).map(({ id, name }) => ({ id, name })),
    [{ id: 'fixture-ccu', name: 'Fixture CCU' }]);
  await handlers.get('select_connection')('fixture-ccu');
  const result = await handlers.get('list_devices')();
  assert.equal(result.length, 1);
  assert.equal(result[0].name, 'Test outdoor sensor');
  assert.deepEqual(result[0].data,
    { id: `fixture-ccu:${stho.serial}`, connectionId: 'fixture-ccu', serial: stho.serial });
  assert.deepEqual(result[0].store.points, stho.points);
  assert.equal(requests.some(request => request.url.includes(serial) || request.url.includes(slo.serial)), false);
  assert.equal(/password|username|mqttUrl|restUrl/.test(JSON.stringify(result)), false);
  driver.devices = [{ getData: () => result[0].data }];
  assert.deepEqual(await handlers.get('list_devices')(), []);
  for (const missing of ['ACTUAL_TEMPERATURE', 'HUMIDITY']) {
    const incomplete = await setup(t, SthoDriver, { handler: (req, res) => {
      const mask = new URL(req.url, 'http://fixture').searchParams.get('~path');
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(mask === '/device/*'
        ? [{ '~path': `/device/${stho.serial}`, type: 'HmIP-STHO-A' }]
        : stho.metadata.filter(point => point.id !== missing)));
    } });
    const otherHandlers = new Map();
    await incomplete.driver.onPair({ setHandler: (name, handler) => otherHandlers.set(name, handler) });
    await otherHandlers.get('select_connection')('fixture-ccu');
    assert.deepEqual(await otherHandlers.get('list_devices')(), []);
  }
});

async function addStho(env) {
  const device = new SthoDevice(env.homey, env.driver,
    { id: `fixture-ccu:${stho.serial}`, serial: stho.serial, connectionId: 'fixture-ccu' }, { points: stho.points });
  env.driver.devices = [device];
  await device.onInit();
  await until(() => device.getAvailable());
  await device.updates;
  return device;
}

test('STHO MQTT updates native values and diagnostics, skips repeated writes and handles invalid state, statuses and faults', async t => {
  const env = await setup(t, SthoDriver);
  for (const [topic, pv] of Object.entries(stho.values)) await env.publish(topic, pv);
  const device = await addStho(env);
  assert.equal(device.getCapabilityValue('measure_temperature'), -5.3);
  assert.equal(device.getCapabilityValue('measure_humidity'), 67);
  assert.equal(device.getCapabilityValue('measure_battery'), 80);
  assert.equal(device.getCapabilityValue('alarm_battery'), false);
  assert.equal(device.getCapabilityValue('measure_voltage'), 2.85);
  assert.equal(device.getCapabilityValue('measure_signal_strength'), -63);
  assert.equal(device.describe().model, 'HmIP-STHO-A');
  assert.equal(device.describe().capabilities.measure_temperature, -5.3);
  assert.equal(device.describe().datapoints.length, stho.points.length);
  const writes = [];
  const write = device.setCapabilityValue.bind(device);
  device.setCapabilityValue = async (capability, value) => {
    writes.push({ capability, value });
    await write(capability, value);
  };
  for (const ts of [2000, 2001]) await env.publish(stho.topic('ACTUAL_TEMPERATURE'), { v: 0, ts, s: 0 });
  await until(() => device.state.values.get(stho.topic('ACTUAL_TEMPERATURE'))?.ts === 2001);
  await device.updates;
  assert.deepEqual(writes, [{ capability: 'measure_temperature', value: 0 }]);
  await env.publish(stho.topic('HUMIDITY'), { v: 99, ts: 2000, s: 0 });
  await until(() => device.getCapabilityValue('measure_humidity') === 99);
  await env.publish(stho.topic('ACTUAL_TEMPERATURE'), { v: 'bad', ts: 3000, s: 0 });
  await until(() => device.getCapabilityValue('measure_temperature') === null && !device.getAvailable());
  assert.equal(device.describe().capabilities.measure_temperature, null);
  assert.equal(device.describe().reason, 'device.state_missing');
  assert.equal(device.getCapabilityValue('measure_humidity'), 99);
  await env.publish(stho.topic('ACTUAL_TEMPERATURE'), { v: 1.2, ts: 3001, s: 0 });
  await until(() => device.getAvailable());
  await env.publish(stho.topic('HUMIDITY_STATUS'), { v: 2, ts: 4000, s: 0 });
  await until(() => device.getCapabilityValue('measure_humidity') === null && !device.getAvailable());
  await env.publish(stho.topic('HUMIDITY_STATUS'), { v: 0, ts: 4001, s: 0 });
  await until(() => device.getAvailable());
  assert.equal(device.getCapabilityValue('measure_humidity'), 99);
  await env.publish(stho.topic('UNREACH'), { v: true, ts: 5000, s: 0 });
  await until(() => device.describe().reason === 'device.unreachable');
  await env.publish(stho.topic('ERROR_CODE'), { v: 7, ts: 5000, s: 0 });
  await env.publish(stho.topic('UNREACH'), { v: false, ts: 5001, s: 0 });
  await until(() => device.describe().reason === 'device.fault');
  assert.equal(device.describe().errorCode, 7);
  await env.publish(stho.topic('ERROR_CODE'), { v: 0, ts: 5001, s: 0 });
  await until(() => device.getAvailable());
  await device.updates;
  assert.deepEqual(env.triggers, []);
  assert.ok(env.events.some(event => event.name === 'srh_device' && event.data.model === 'HmIP-STHO-A'));
});

test('STHO shares one MQTT connection with SRH and SLO and resynchronizes after broker outages without custom events', async t => {
  const env = await setup(t, SthoDriver);
  for (const [topic, pv] of Object.entries({ ...values, ...slo.values, ...stho.values })) await env.publish(topic, pv);
  const climate = await addStho(env);
  const others = [];
  for (const [DriverClass, DeviceClass, fixture] of [[Driver, Device, { serial, points }], [SloDriver, SloDevice, slo]]) {
    const driver = new DriverClass();
    driver.homey = env.homey;
    const device = new DeviceClass(env.homey, driver,
      { id: `fixture-ccu:${fixture.serial}`, serial: fixture.serial, connectionId: 'fixture-ccu' }, { points: fixture.points });
    driver.devices = [device];
    await driver.onInit();
    await device.onInit();
    others.push(device);
  }
  await until(() => others.every(device => device.getAvailable()));
  const connection = env.app.connections.get('fixture-ccu');
  assert.equal(connection.watchers.size, 3);
  assert.equal(Object.keys(env.broker.clients).length, 1);
  connection.retryMin = connection.delay = 30;
  connection.retryMax = 60;
  for (const client of Object.values(env.broker.clients)) client.close();
  await until(() => !climate.getAvailable() && others.every(device => !device.getAvailable()));
  assert.equal(climate.describe().reason, 'device.bridge_offline');
  assert.equal(climate.describe().datapoints.every(point => !point.current), true);
  await env.publish(stho.topic('ACTUAL_TEMPERATURE'), { v: -10.2, ts: 3000, s: 0 });
  await until(() => climate.getAvailable() && others.every(device => device.getAvailable())
    && climate.getCapabilityValue('measure_temperature') === -10.2);
  await Promise.all([climate.updates, ...others.map(device => device.updates)]);
  assert.deepEqual(env.triggers, []);
  await climate.onDeleted();
  assert.equal(connection.closed, false);
  assert.equal(connection.watchers.size, 2);
  assert.ok(env.events.some(event => event.name === 'srh_removed' && event.data === climate.getData().id));
  await env.publish(slo.topic('CURRENT_ILLUMINATION'), { v: 30, ts: 4000, s: 0 });
  await until(() => env.triggers.length === 1);
  await Promise.all(others.map(device => device.onDeleted()));
  assert.equal(connection.closed, true);
  assert.equal(connection.retryTimer, null);
});

test('STHO connection edits preserve identity, count all supported models and clean up on shutdown', async t => {
  const env = await setup(t, SthoDriver);
  const device = await addStho(env);
  const data = { ...device.getData() };
  const saved = await env.app.saveConnection({ ...env.config, id: 'fixture-ccu' });
  assert.equal(saved.found, 7);
  await until(() => device.getAvailable());
  await device.updates;
  assert.deepEqual(device.getData(), data);
  assert.deepEqual(env.triggers, []);
  const events = env.events.length;
  await device.onRenamed();
  assert.equal(env.events.length, events + 1);
  await assert.rejects(env.app.deleteConnection('fixture-ccu'), /errors.in_use/);
  const connection = env.app.connections.get('fixture-ccu');
  await device.onUninit();
  assert.equal(env.app.devices.size, 0);
  assert.equal(connection.closed, true);
  assert.equal(connection.watchers.size, 0);
  await env.app.deleteConnection('fixture-ccu');
});

test('STHO deletion cancels queued updates and malformed stored metadata reports a localized error', async t => {
  const env = await setup(t, SthoDriver);
  const device = await addStho(env);
  let release;
  const write = device.setCapabilityValue.bind(device);
  device.setCapabilityValue = async (capability, value) => {
    if (capability === 'measure_temperature') await new Promise(resolve => { release = resolve; });
    await write(capability, value);
  };
  await env.publish(stho.topic('ACTUAL_TEMPERATURE'), { v: 2, ts: 2000, s: 0 });
  await until(() => release);
  const deletion = device.onDeleted();
  release();
  await deletion;
  await device.restartConnection();
  assert.equal(env.app.devices.size, 0);
  assert.equal(env.app.connections.get('fixture-ccu').closed, true);
  const incomplete = new SthoDevice(env.homey, env.driver, device.getData(), { points: [] });
  await incomplete.onInit();
  assert.equal(incomplete.getAvailable(), false);
  assert.equal(incomplete.describe().reason, 'errors.no_climate');
  await incomplete.onDeleted();
});

test('SWDM pairing filters models, requires STATE, skips existing pairings and stores no credentials', async t => {
  const { driver, requests } = await setup(t, SwdmDriver);
  const handlers = new Map();
  await driver.onPair({ setHandler: (name, handler) => handlers.set(name, handler) });
  await assert.rejects(handlers.get('list_devices')(), /errors.connection_missing/);
  assert.deepEqual((await handlers.get('connections')()).map(({ id, name }) => ({ id, name })),
    [{ id: 'fixture-ccu', name: 'Fixture CCU' }]);
  await handlers.get('select_connection')('fixture-ccu');
  const result = await handlers.get('list_devices')();
  assert.equal(result.length, 1);
  assert.equal(result[0].name, 'Test magnetic contact');
  assert.deepEqual(result[0].data,
    { id: `fixture-ccu:${swdm.serial}`, connectionId: 'fixture-ccu', serial: swdm.serial });
  assert.deepEqual(result[0].store.points, swdm.points);
  assert.equal(requests.some(request => [serial, slo.serial, stho.serial].some(id => request.url.includes(id))), false);
  assert.equal(/password|username|mqttUrl|restUrl/.test(JSON.stringify(result)), false);
  driver.devices = [{ getData: () => result[0].data }];
  assert.deepEqual(await handlers.get('list_devices')(), []);
  const incomplete = await setup(t, SwdmDriver, { handler: (req, res) => {
    const mask = new URL(req.url, 'http://fixture').searchParams.get('~path');
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(mask === '/device/*'
      ? [{ '~path': `/device/${swdm.serial}`, type: 'HmIP-SWDM-2' }]
      : swdm.metadata.filter(point => point.id !== 'STATE')));
  } });
  const otherHandlers = new Map();
  await incomplete.driver.onPair({ setHandler: (name, handler) => otherHandlers.set(name, handler) });
  await otherHandlers.get('select_connection')('fixture-ccu');
  assert.deepEqual(await otherHandlers.get('list_devices')(), []);
});

async function addPs(env) {
  const device = new PsDevice(env.homey, env.driver,
    { id: `fixture-ccu:${ps.serial}`, serial: ps.serial, connectionId: 'fixture-ccu' }, { points: ps.points });
  env.driver.devices = [device];
  await device.onInit();
  await until(() => device.getAvailable());
  await device.updates;
  return device;
}

function switchWrites(env) {
  return env.requests.filter(request => request.body?.writePVs?.length);
}

test('PS-2 missing diagnostic reports permit startup, commands and reconnect during recovery grace', async t => {
  const env = await setup(t, PsDriver);
  const connection = env.app.getConnection('fixture-ccu');
  connection.snapshotGrace = 120000;
  await env.publish(ps.topic('STATE', '2'), { v: true, ts: 2000, s: 0 });
  await env.publish(ps.topic('UNREACH'), { v: false, ts: 2000, s: 0 });
  const device = await addPs(env);
  const check = () => {
    const description = device.describe();
    assert.equal(description.available, true);
    assert.equal(description.reason, null);
    assert.equal(description.faultStatusUnknown, true);
    assert.equal(description.errorCode, null);
    assert.equal(device.getCapabilityValue('alarm_heat'), null);
    assert.equal(device.getCapabilityValue('measure_temperature'), null);
    for (const id of ['ERROR_CODE', 'ERROR_OVERHEAT', 'ERROR_OVERLOAD', 'ACTUAL_TEMPERATURE']) {
      const point = description.datapoints.find(point => point.id === id);
      assert.equal(point.pv, null);
      assert.equal(point.current, false);
      assert.equal(point.invalid, false);
    }
    assert.equal(env.requests.filter(request => request.body?.readPaths?.length).length, 0);
  };
  check();
  assert.equal(device.getCapabilityValue('onoff'), true);
  const off = device.capabilityListeners.get('onoff')(false);
  await until(() => switchWrites(env).length === 1);
  await env.publish(ps.topic('STATE', '2'), { v: false, ts: 2001, s: 0 });
  await off;
  check();
  const epoch = connection.epoch;
  connection.delay = 5;
  for (const client of Object.values(env.broker.clients)) client.close();
  await until(() => connection.connected && connection.epoch > epoch && device.getAvailable());
  await device.updates;
  check();
  assert.equal(device.getCapabilityValue('onoff'), false);
  assert.equal(switchWrites(env).length, 1);
});

test('PS-2 retained MQTT with uncertain diagnostic placeholders initializes during recovery grace and commands remain immediate', async t => {
  const env = await setup(t, PsDriver);
  const uncertain = new Set(['ERROR_CODE', 'ERROR_OVERHEAT', 'ERROR_OVERLOAD', 'ACTUAL_TEMPERATURE']);
  for (const point of ps.points) {
    await env.publish(point.topic, uncertain.has(point.id)
      ? { v: point.type === 'BOOL' ? false : 0, ts: point.id === 'ERROR_CODE' ? 1500 : 0, s: 100 }
      : ps.values[point.topic]);
  }
  const connection = env.app.getConnection('fixture-ccu');
  connection.snapshotGrace = 120000;
  connection.snapshotInterval = 1000;
  const device = await addPs(env);
  assert.equal(device.getAvailable(), true);
  assert.equal(device.describe().faultStatusUnknown, true);
  assert.equal(device.describe().errorCode, null);
  assert.equal(device.getCapabilityValue('alarm_heat'), null);
  assert.equal(device.getCapabilityValue('measure_temperature'), null);
  assert.equal(env.requests.filter(request => request.body?.readPaths?.length).length, 0);
  const on = device.capabilityListeners.get('onoff')(true);
  await until(() => switchWrites(env).length === 1);
  await env.publish(ps.topic('STATE', '2'), { v: true, ts: 2000, s: 0 });
  await on;
  assert.equal(device.getCapabilityValue('onoff'), true);
  assert.equal(env.requests.filter(request => request.body?.readPaths?.length).length, 0);
  const epoch = connection.epoch;
  connection.delay = 5;
  for (const client of Object.values(env.broker.clients)) client.close();
  await until(() => connection.connected && connection.epoch > epoch && device.getAvailable());
  await device.updates;
  assert.equal(device.describe().faultStatusUnknown, true);
  assert.equal(device.describe().errorCode, null);
  assert.equal(device.getCapabilityValue('onoff'), true);
  assert.equal(switchWrites(env).length, 1);
  assert.equal(env.requests.filter(request => request.body?.readPaths?.length).length, 0);
});

test('PS-2 cold-start diagnostics stay unknown while live state and reachability enable confirmed commands', async t => {
  const env = await setup(t, PsDriver);
  const connection = env.app.getConnection('fixture-ccu');
  const snapshot = connection.veap.snapshot.bind(connection.veap);
  const coldTopics = new Set([ps.topic('STATE', '2'), ps.topic('UNREACH'), ps.topic('ERROR_CODE'),
    ps.topic('ERROR_OVERHEAT'), ps.topic('ERROR_OVERLOAD'), ps.topic('ACTUAL_TEMPERATURE')]);
  connection.veap.snapshot = async points => (await snapshot(points)).map(reading => coldTopics.has(reading.topic)
    ? { ...reading, pv: { ...reading.pv, ts: reading.topic === ps.topic('ERROR_CODE') ? 1500 : 0, s: 100 } } : reading);
  const device = new PsDevice(env.homey, env.driver,
    { id: `fixture-ccu:${ps.serial}`, serial: ps.serial, connectionId: 'fixture-ccu' }, { points: ps.points });
  env.driver.devices = [device];
  await device.onInit();
  await until(() => device.state?.values.has(ps.topic('STATE', '2')));
  await device.updates;
  const action = device.capabilityListeners.get('onoff');
  await assert.rejects(action(true), /errors.switch_unavailable/);
  await env.publish(ps.topic('UNREACH'), { v: false, ts: 2000, s: 0 });
  await device.updates;
  assert.equal(device.getAvailable(), false);
  await env.publish(ps.topic('STATE', '2'), { v: true, ts: 2000, s: 0 });
  await until(() => device.getAvailable());
  await device.updates;
  assert.equal(device.getCapabilityValue('onoff'), true);
  assert.equal(device.describe().faultStatusUnknown, true);
  assert.equal(device.describe().errorCode, null);
  assert.equal(device.getCapabilityValue('alarm_heat'), null);
  assert.equal(device.getCapabilityValue('measure_temperature'), null);
  assert.deepEqual(device.describe().datapoints.find(point => point.id === 'ERROR_CODE').pv, { v: 0, ts: 1500, s: 100 });
  assert.equal(switchWrites(env).length, 0);
  const off = action(false);
  await until(() => switchWrites(env).length === 1);
  await env.publish(ps.topic('STATE', '2'), { v: false, ts: 2001, s: 0 });
  await off;
  assert.equal(device.getCapabilityValue('onoff'), false);
  await env.publish(ps.topic('ERROR_CODE'), { v: 7, ts: 3000, s: 0 }, { retain: false });
  await until(() => device.describe().reason === 'device.fault');
  await assert.rejects(action(true), /errors.switch_unavailable/);
  const epoch = connection.epoch;
  connection.delay = 5;
  for (const client of Object.values(env.broker.clients)) client.close();
  await until(() => connection.connected && connection.epoch > epoch
    && device.state.values.get(ps.topic('ERROR_CODE'))?.s === 100);
  await device.updates;
  assert.equal(device.getAvailable(), false);
  assert.equal(device.describe().reason, 'device.fault');
  assert.equal(device.describe().errorCode, 7);
  await assert.rejects(action(true), /errors.switch_unavailable/);
  assert.equal(switchWrites(env).length, 1);
  await env.publish(ps.topic('ERROR_CODE'), { v: 0, ts: 4000, s: 0 });
  await until(() => device.getAvailable());
  assert.equal(device.describe().faultStatusUnknown, false);
  assert.equal(device.describe().errorCode, 0);
});

for (const [id, reason] of [['ERROR_OVERHEAT', 'device.overheat'], ['ERROR_OVERLOAD', 'device.overload']]) {
  test(`PS-2 confirmed ${id} blocks commands through uncertain retained reports and reconnect until a valid clear`, async t => {
    const env = await setup(t, PsDriver);
    for (const [topic, pv] of Object.entries(ps.values)) await env.publish(topic, pv);
    const connection = env.app.getConnection('fixture-ccu');
    connection.snapshotGrace = 120000;
    const device = await addPs(env);
    const action = device.capabilityListeners.get('onoff');
    const topic = ps.topic(id);
    await env.publish(topic, { v: true, ts: 2000, s: 0 });
    await until(() => device.describe().reason === reason);
    await assert.rejects(action(true), /errors.switch_unavailable/);
    await env.publish(topic, { v: false, ts: 2001, s: 100 });
    await until(() => device.state.values.get(topic)?.s === 100);
    await device.updates;
    assert.equal(device.describe().reason, reason);
    assert.equal(device.getAvailable(), false);
    await assert.rejects(action(true), /errors.switch_unavailable/);
    const epoch = connection.epoch;
    connection.delay = 5;
    for (const client of Object.values(env.broker.clients)) client.close();
    await until(() => connection.connected && connection.epoch > epoch && device.state.seen.has(topic));
    await device.updates;
    assert.equal(device.describe().reason, reason);
    assert.equal(device.getAvailable(), false);
    if (id === 'ERROR_OVERHEAT') assert.equal(device.getCapabilityValue('alarm_heat'), true);
    await assert.rejects(action(true), /errors.switch_unavailable/);
    assert.equal(switchWrites(env).length, 0);
    await env.publish(topic, { v: false, ts: 3000, s: 0 });
    await until(() => device.getAvailable());
    await device.updates;
    assert.equal(device.getCapabilityValue('alarm_heat'), false);
    await action(false);
    assert.equal(switchWrites(env).length, 1);
  });
}

test('PS-2 pairing selects only unpaired plugs with separate feedback and writable STATE metadata', async t => {
  const env = await setup(t, PsDriver);
  const handlers = new Map();
  await env.driver.onPair({ setHandler: (name, handler) => handlers.set(name, handler) });
  await handlers.get('select_connection')('fixture-ccu');
  const result = await handlers.get('list_devices')();
  assert.equal(result.length, 1);
  assert.equal(result[0].name, 'Test plug');
  assert.deepEqual(result[0].store.points, ps.points);
  assert.deepEqual(result[0].data,
    { id: `fixture-ccu:${ps.serial}`, connectionId: 'fixture-ccu', serial: ps.serial });
  assert.equal(/password|username|mqttUrl|restUrl/.test(JSON.stringify(result)), false);
  env.driver.devices = [{ getData: () => result[0].data }];
  assert.deepEqual(await handlers.get('list_devices')(), []);
  const incomplete = await setup(t, PsDriver, { handler: (req, res) => {
    const mask = new URL(req.url, 'http://fixture').searchParams.get('~path');
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(mask === '/device/*'
      ? [{ '~path': `/device/${ps.serial}`, type: 'HmIP-PS-2' }]
      : ps.metadata.filter(point => !(point.operations & 2))));
  } });
  const missing = new Map();
  await incomplete.driver.onPair({ setHandler: (name, handler) => missing.set(name, handler) });
  await missing.get('select_connection')('fixture-ccu');
  assert.deepEqual(await missing.get('list_devices')(), []);
});

test('PS-2 canonical and 9YM plugs pair together, appear in settings and route commands by serial', async t => {
  const plugs = [
    { serial: 'TESTPS2A001', type: 'HmIP-PS-2', title: 'Plug A' },
    { serial: 'TESTPS2B001', type: ps.model, title: 'Plug B' },
    { serial: 'TESTPS2C001', type: ps.model, title: 'Plug C' },
  ];
  const metadata = new Map(plugs.map(plug => [plug.serial, ps.metadata.map(point => ({
    ...point, '~path': point['~path'].replace(ps.serial, plug.serial),
    mqttStatusTopic: point.mqttStatusTopic.replace(ps.serial, plug.serial),
  }))]));
  const values = new Map(plugs.flatMap((plug, index) => ps.points.map(point => [
    point.path.replace(ps.serial, plug.serial),
    { ...ps.values[point.topic], ...(point.id === 'STATE' && point.channel === '2' ? { v: index === 1 } : {}) },
  ])));
  const writes = [];
  const env = await setup(t, PsDriver, { handler: async (req, res) => {
    const url = new URL(req.url, 'http://fixture');
    res.setHeader('Content-Type', 'application/json');
    if (url.pathname === '/~query') {
      const mask = url.searchParams.get('~path');
      const plug = plugs.find(plug => mask === `/device/${plug.serial}/*/*`);
      res.end(JSON.stringify(mask === '/device/*'
        ? plugs.map(plug => ({ ...plug, '~path': `/device/${plug.serial}` })) : metadata.get(plug?.serial) || []));
    } else if (url.pathname === '/~exgdata') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString());
      writes.push(...body.writePVs);
      res.end(JSON.stringify({ readResults: body.readPaths.map(path => ({ pv: values.get(path) })),
        writeErrors: body.writePVs.map(() => null) }));
    } else { res.statusCode = 404; res.end('{}'); }
  } });
  const api = require('../api');
  assert.deepEqual(await api.getDevices({ homey: env.homey }), []);
  const saved = await env.app.saveConnection({ ...env.config, id: 'fixture-ccu' });
  assert.equal(saved.found, 3);
  const handlers = new Map();
  await env.driver.onPair({ setHandler: (name, handler) => handlers.set(name, handler) });
  await handlers.get('select_connection')(saved.id);
  const discovered = await handlers.get('list_devices')();
  assert.deepEqual(discovered.map(device => device.data.serial), plugs.map(plug => plug.serial));
  const paired = discovered.map(device => new PsDevice(env.homey, env.driver, device.data, device.store));
  env.driver.devices = paired;
  for (const device of paired) await device.onInit();
  await until(() => paired.every(device => device.getAvailable()));
  await Promise.all(paired.map(device => device.updates));
  const devices = await api.getDevices({ homey: env.homey });
  assert.deepEqual(devices.map(device => device.serial), plugs.map(plug => plug.serial));
  assert.equal(devices.every(device => device.model === 'HmIP-PS-2' && device.available), true);
  assert.deepEqual(devices.map(device => device.capabilities.onoff), [false, true, false]);
  assert.deepEqual(await handlers.get('list_devices')(), []);
  const connection = env.app.getConnection(saved.id);
  assert.equal(connection.watchers.size, 3);
  assert.equal(Object.keys(env.broker.clients).length, 1);
  assert.deepEqual(writes, []);
  const action = paired[2].capabilityListeners.get('onoff')(true);
  await until(() => writes.length === 1);
  assert.deepEqual(writes, [{ path: `/device/${plugs[2].serial}/3/STATE`, pv: { v: true } }]);
  await env.publish(ps.topic('STATE', '2').replace(ps.serial, plugs[2].serial), { v: true, ts: 2000, s: 0 });
  await action;
  assert.deepEqual(paired.map(device => device.getCapabilityValue('onoff')), [false, true, true]);
  assert.deepEqual(env.triggers, []);
  await Promise.all(paired.map(device => device.onDeleted()));
  assert.equal(connection.watchers.size, 0);
  assert.equal(connection.closed, true);
  assert.deepEqual(await api.getDevices({ homey: env.homey }), []);
});

test('PS-2 Homey on/off actions write the first virtual channel and wait for actual relay feedback', async t => {
  const env = await setup(t, PsDriver);
  const device = await addPs(env);
  assert.equal(device.getCapabilityValue('onoff'), false);
  assert.equal(device.getCapabilityValue('measure_temperature'), 27.5);
  assert.equal(device.getCapabilityValue('alarm_heat'), false);
  assert.equal(device.hasCapability('measure_battery'), false);
  assert.deepEqual(switchWrites(env), []);
  assert.deepEqual(env.triggers, []);
  let completed = false;
  const action = device.capabilityListeners.get('onoff');
  const on = action(true).then(() => { completed = true; });
  await until(() => switchWrites(env).length === 1);
  assert.deepEqual(switchWrites(env)[0].body,
    { readPaths: [], writePVs: [{ path: `/device/${ps.serial}/3/STATE`, pv: { v: true } }] });
  await env.publish(ps.topic('STATE', '3'), { v: true, ts: 2000, s: 0 });
  await until(() => device.state.values.get(ps.topic('STATE', '3'))?.ts === 2000);
  await device.updates;
  assert.equal(device.getCapabilityValue('onoff'), false);
  assert.equal(completed, false);
  await env.publish(ps.topic('STATE', '2'), { v: true, ts: 2000, s: 0 });
  await on;
  assert.equal(device.getCapabilityValue('onoff'), true);
  const off = action(false);
  const onAgain = action(true);
  await until(() => switchWrites(env).length === 2);
  assert.equal(switchWrites(env)[1].body.writePVs[0].pv.v, false);
  await env.publish(ps.topic('STATE', '2'), { v: false, ts: 2000, s: 0 });
  await off;
  await until(() => switchWrites(env).length === 3);
  await env.publish(ps.topic('STATE', '2'), { v: true, ts: 2000, s: 0 });
  await onAgain;
  assert.deepEqual(switchWrites(env).map(request => request.body.writePVs[0].pv.v), [true, false, true]);
  const count = switchWrites(env).length;
  await env.publish(ps.topic('STATE', '2'), { v: false, ts: 2001, s: 0 });
  await until(() => device.getCapabilityValue('onoff') === false);
  assert.equal(switchWrites(env).length, count);
  assert.equal(device.describe().datapoints.length, ps.points.length);
});

test('PS-2 rejects invalid, failed and unconfirmed commands without changing confirmed relay state', async t => {
  const env = await setup(t, PsDriver);
  const device = await addPs(env);
  device.commandTimeout = 30;
  const action = device.capabilityListeners.get('onoff');
  await assert.rejects(action('false'), /errors.switch_value/);
  assert.equal(switchWrites(env).length, 0);
  const connection = env.app.getConnection('fixture-ccu');
  const write = connection.veap.writeBoolean.bind(connection.veap);
  connection.veap.writeBoolean = async () => { throw new Error('errors.auth'); };
  await assert.rejects(action(true), /errors.auth/);
  assert.equal(device.pendingCommand, null);
  connection.veap.writeBoolean = write;
  await assert.rejects(action(true), /errors.switch_unconfirmed/);
  assert.equal(device.getCapabilityValue('onoff'), false);
  assert.equal(device.getAvailable(), true);
  assert.equal(device.pendingCommand, null);
  await action(false);
  assert.equal(switchWrites(env).length, 2);
});

test('PS-2 cannot confirm an old Homey value while newer opposite relay feedback is being applied', async t => {
  const env = await setup(t, PsDriver);
  const device = await addPs(env);
  device.commandTimeout = 50;
  let releaseHttp, releaseCapability;
  const httpGate = new Promise(resolve => { releaseHttp = resolve; });
  const capabilityGate = new Promise(resolve => { releaseCapability = resolve; });
  t.after(releaseHttp);
  t.after(releaseCapability);
  env.app.getConnection('fixture-ccu').veap.writeBoolean = async () => httpGate;
  let writing = false;
  const write = device.setCapabilityValue.bind(device);
  device.setCapabilityValue = async (capability, value) => {
    if (capability === 'onoff' && value === true) { writing = true; await capabilityGate; }
    await write(capability, value);
  };
  const pending = assert.rejects(device.capabilityListeners.get('onoff')(false), /errors.switch_unconfirmed/);
  await until(() => device.pendingCommand);
  await env.publish(ps.topic('STATE', '2'), { v: true, ts: 2000, s: 0 });
  await until(() => writing);
  assert.equal(device.getCapabilityValue('onoff'), false);
  releaseHttp();
  await pending;
  releaseCapability();
  await device.updates;
  assert.equal(device.getCapabilityValue('onoff'), true);
});

test('PS-2 keeps commands ordered when confirmation times out before a delayed HTTP response', async t => {
  const env = await setup(t, PsDriver);
  const device = await addPs(env);
  device.commandTimeout = 30;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  t.after(release);
  let sent = 0;
  env.app.getConnection('fixture-ccu').veap.writeBoolean = async () => {
    sent++;
    if (sent === 1) await gate;
  };
  const action = device.capabilityListeners.get('onoff');
  const results = Promise.allSettled([action(true), action(false)]);
  await until(() => sent === 1);
  await until(() => device.pendingCommand === null);
  assert.equal(sent, 1);
  release();
  const settled = await results;
  assert.equal(settled[0].status, 'rejected');
  assert.match(settled[0].reason.message, /errors.switch_unconfirmed/);
  assert.equal(settled[1].status, 'fulfilled');
  assert.equal(sent, 2);
});

test('PS-2 overheat, unreachable, invalid state and broker outage block commands until valid recovery', async t => {
  const env = await setup(t, PsDriver);
  const device = await addPs(env);
  const action = device.capabilityListeners.get('onoff');
  for (const [id, pv, reason] of [
    ['ERROR_OVERHEAT', { v: true, ts: 2000, s: 0 }, 'device.overheat'],
    ['UNREACH', { v: true, ts: 2000, s: 0 }, 'device.unreachable'],
    ['STATE', { v: 'false', ts: 2000, s: 0 }, 'device.state_missing'],
  ]) {
    const topic = ps.topic(id, id === 'STATE' ? '2' : undefined);
    await env.publish(topic, pv);
    await until(() => device.describe().reason === reason && !device.getAvailable());
    await assert.rejects(action(true), /errors.switch_unavailable/);
    await env.publish(topic, { v: false, ts: 2001, s: 0 });
    await until(() => device.getAvailable() && device.state.availability() === null);
    await device.updates;
  }
  assert.equal(switchWrites(env).length, 0);
  const pending = assert.rejects(action(true), /errors.switch_unavailable/);
  await until(() => switchWrites(env).length === 1);
  for (const client of Object.values(env.broker.clients)) client.close();
  await pending;
  assert.equal(device.pendingCommand, null);
  await assert.rejects(action(false), /errors.switch_unavailable/);
});

test('PS-2 rejects control while reconnect initialization is queued behind a slow capability update', async t => {
  const env = await setup(t, PsDriver);
  const device = await addPs(env);
  const connection = env.app.getConnection('fixture-ccu');
  connection.delay = 10;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  t.after(release);
  let writing = false;
  const write = device.setCapabilityValue.bind(device);
  device.setCapabilityValue = async (capability, value) => {
    if (capability === 'measure_temperature' && value === 30) { writing = true; await gate; }
    await write(capability, value);
  };
  await env.publish(ps.topic('ACTUAL_TEMPERATURE'), { v: 30, ts: 2000, s: 0 });
  await until(() => writing);
  const epoch = connection.epoch;
  for (const client of Object.values(env.broker.clients)) client.close();
  await until(() => connection.epoch > epoch && connection.connected);
  assert.equal(device.getAvailable(), true);
  await assert.rejects(device.capabilityListeners.get('onoff')(true), /errors.switch_unavailable/);
  assert.equal(switchWrites(env).length, 0);
  release();
  await until(() => device.connectionEpoch === connection.epoch && device.getAvailable());
  await device.updates;
  await device.capabilityListeners.get('onoff')(false);
  assert.equal(switchWrites(env).length, 1);
});

for (const mode of ['outage', 'connection edit', 'deletion', 'shutdown']) {
  test(`PS-2 ${mode} cancels pending and queued commands without replaying them after recovery`, async t => {
    const env = await setup(t, PsDriver);
    const device = await addPs(env);
    const connection = env.app.getConnection('fixture-ccu');
    connection.delay = 10;
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    t.after(release);
    let sent = 0;
    connection.veap.writeBoolean = async () => { sent++; await gate; };
    const action = device.capabilityListeners.get('onoff');
    const results = Promise.allSettled([action(false), action(true)]);
    await until(() => sent === 1);
    // Resolve matching feedback while the HTTP acknowledgement is still blocked.
    await env.publish(ps.topic('STATE', '2'), { v: false, ts: 2000, s: 0 });
    await until(() => device.pendingCommand === null);
    if (mode === 'outage') {
      const epoch = connection.epoch;
      for (const client of Object.values(env.broker.clients)) client.close();
      await until(() => connection.epoch > epoch && device.getAvailable());
    } else if (mode === 'connection edit') {
      await env.app.saveConnection({ ...env.config, id: 'fixture-ccu' });
      await until(() => device.getAvailable());
    } else if (mode === 'deletion') await device.onDeleted();
    else await env.app.onUninit();
    release();
    const settled = await results;
    assert.equal(settled.every(result => result.status === 'rejected'
      && /errors.switch_unavailable/.test(result.reason.message)), true);
    assert.equal(sent, 1);
    assert.equal(switchWrites(env).length, 0);
    assert.equal(device.pendingCommand, null);
  });
}

async function addSwdm(env, metadata = swdm.points) {
  const device = new SwdmDevice(env.homey, env.driver,
    { id: `fixture-ccu:${swdm.serial}`, serial: swdm.serial, connectionId: 'fixture-ccu' }, { points: metadata });
  env.driver.devices = [device];
  await device.onInit();
  await until(() => device.getAvailable());
  await device.updates;
  return device;
}

for (const existing of [false, true]) {
  test(`SWDM ${existing ? 'already paired' : 'new'} device has no tamper capability after initialization`, async t => {
    const env = await setup(t, SwdmDriver);
    const legacyPoint = {
      ...swdm.points.find(point => point.id === 'LOW_BAT'),
      id: 'SABOTAGE', path: `/device/${swdm.serial}/0/SABOTAGE`,
      topic: `device/status/${swdm.serial}/0/SABOTAGE`,
    };
    const metadata = existing ? [...swdm.points, legacyPoint] : swdm.points;
    const device = new SwdmDevice(env.homey, env.driver,
      { id: `fixture-ccu:${swdm.serial}`, serial: swdm.serial, connectionId: 'fixture-ccu' }, { points: metadata });
    env.driver.devices = [device];
    if (existing) device.capabilities.set('alarm_tamper', true);
    await device.onInit();
    await until(() => device.getAvailable());
    await device.updates;
    const manifest = require('../drivers/HmIP-SWDM-2/driver.compose.json');
    assert.equal(manifest.capabilities.includes('alarm_tamper'), false);
    assert.deepEqual([...device.capabilities.keys()].sort(), [...manifest.capabilities].sort());
    assert.equal(Object.hasOwn(device.describe().capabilities, 'alarm_tamper'), false);
    if (existing) {
      await env.publish(legacyPoint.topic, { v: true, ts: 2000, s: 0 });
      await until(() => device.describe().datapoints.find(point => point.id === 'SABOTAGE')?.pv?.v === true);
      await device.updates;
      assert.equal(device.hasCapability('alarm_tamper'), false);
      assert.equal(Object.hasOwn(device.describe().capabilities, 'alarm_tamper'), false);
    }
    assert.deepEqual(env.triggers, []);
  });
}

for (const type of ['BOOL', 'ENUM']) {
  test(`SWDM ${type} MQTT bursts preserve every short true-false-true edge through slow writes and a delayed snapshot`, async t => {
    const env = await setup(t, SwdmDriver);
    for (const [topic, pv] of Object.entries(swdm.values)) {
      await env.publish(topic, topic === swdm.topic('STATE') && type === 'BOOL' ? { ...pv, v: false } : pv);
    }
    const connection = env.app.getConnection('fixture-ccu');
    const snapshot = connection.veap.snapshot.bind(connection.veap);
    let releaseSnapshot;
    const snapshotGate = new Promise(resolve => { releaseSnapshot = resolve; });
    t.after(releaseSnapshot);
    let snapshotWaiting = false;
    connection.veap.snapshot = async points => {
      const result = await snapshot(points);
      snapshotWaiting = true;
      await snapshotGate;
      return result;
    };
    const metadata = swdm.points.map(point => point.id === 'STATE' ? { ...point, type } : point);
    const device = await addSwdm(env, metadata);
    await until(() => snapshotWaiting);
    assert.deepEqual(env.triggers, []);
    const writes = [];
    const write = device.setCapabilityValue.bind(device);
    let releaseWrite;
    const writeGate = new Promise(resolve => { releaseWrite = resolve; });
    t.after(releaseWrite);
    let writing = false;
    device.setCapabilityValue = async (capability, value) => {
      if (capability === 'alarm_contact') {
        writing = true;
        if (!writes.length) await writeGate;
        writes.push(value);
      }
      await write(capability, value);
    };
    const expected = Array.from({ length: 41 }, (_, index) => index % 2 === 0);
    // No waiting between reports or timestamp increments: all arrive behind the first pending write.
    await Promise.all(expected.map(value => env.publish(swdm.topic('STATE'), {
      v: type === 'BOOL' ? value : Number(value), ts: 1000, s: 0,
    })));
    await until(() => writing);
    assert.deepEqual(writes, []);
    assert.deepEqual(env.triggers, []);
    assert.equal(device.getCapabilityValue('alarm_contact'), false);
    releaseWrite();
    await until(() => env.triggers.length === expected.length);
    await device.updates;
    assert.deepEqual(writes, expected);
    assert.deepEqual(env.triggers.map(trigger => trigger.args[1].state), expected);
    assert.equal(env.triggers.every(trigger => trigger.id === 'HmIP-SWDM-2-changed'), true);
    releaseSnapshot();
    await until(() => device.state.diagnostics().every(point => point.current));
    // Enqueue a newer same-value report after the old snapshot to also check write suppression.
    await env.publish(swdm.topic('STATE'), { v: type === 'BOOL' ? true : 1, ts: 2000, s: 0 });
    await until(() => device.state.values.get(swdm.topic('STATE'))?.ts === 2000);
    await device.updates;
    assert.deepEqual(writes, expected);
    assert.equal(device.getCapabilityValue('alarm_contact'), true);
    assert.equal(env.triggers.length, expected.length);
    const updates = env.events.filter(event => event.name === 'srh_device' && event.data.model === 'HmIP-SWDM-2');
    assert.ok(updates.length >= expected.length);
    assert.equal(device.describe().datapoints.length, swdm.points.length);
  });
}

test('SWDM waits for Flow completion, handles a rejected trigger and still reports subsequent closing/opening edges', async t => {
  const env = await setup(t, SwdmDriver);
  const device = await addSwdm(env);
  const trigger = env.driver.changed.trigger;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  t.after(release);
  env.driver.changed.trigger = async (...args) => {
    await trigger(...args);
    if (args[1].state === true && env.triggers.length === 1) {
      await gate;
      throw new Error('Synthetic Flow failure');
    }
  };
  await Promise.all([1, 0, 1].map(v => env.publish(swdm.topic('STATE'), { v, ts: 2000, s: 0 })));
  await until(() => env.triggers.length === 1);
  assert.equal(device.getCapabilityValue('alarm_contact'), true);
  release();
  await until(() => env.triggers.length === 3);
  await device.updates;
  assert.deepEqual(env.triggers.map(trigger => trigger.args[1].state), [true, false, true]);
  assert.equal(device.getAvailable(), true);
});

test('SWDM clears invalid state and optional values, distinguishes faults and does not invent changes on recovery', async t => {
  const env = await setup(t, SwdmDriver);
  const device = await addSwdm(env);
  assert.equal(device.getCapabilityValue('measure_battery'), 80);
  assert.equal(device.getCapabilityValue('measure_voltage'), 2.85);
  assert.equal(device.describe().capabilities.alarm_contact, false);
  assert.equal(device.getCapabilityValue('alarm_battery'), false);
  assert.equal(device.hasCapability('alarm_tamper'), false);
  assert.equal(device.getCapabilityValue('measure_signal_strength'), -63);
  await env.publish(swdm.topic('STATE'), { v: 'false', ts: 2000, s: 0 });
  await until(() => device.getCapabilityValue('alarm_contact') === null && !device.getAvailable());
  assert.equal(device.describe().reason, 'device.state_missing');
  await env.publish(swdm.topic('STATE'), { v: 1, ts: 2001, s: 0 });
  await until(() => device.getAvailable());
  await env.publish(swdm.topic('UNREACH'), { v: true, ts: 3000, s: 0 });
  await until(() => device.describe().reason === 'device.unreachable');
  await env.publish(swdm.topic('STATE'), { v: 0, ts: 3000, s: 0 });
  await until(() => device.getCapabilityValue('alarm_contact') === false);
  await env.publish(swdm.topic('ERROR_CODE'), { v: 7, ts: 3000, s: 0 });
  await env.publish(swdm.topic('UNREACH'), { v: false, ts: 3001, s: 0 });
  await until(() => device.describe().reason === 'device.fault');
  assert.equal(device.describe().errorCode, 7);
  await env.publish(swdm.topic('ERROR_CODE'), { v: 0, ts: 3001, s: 0 });
  await until(() => device.getAvailable());
  await env.publish(swdm.topic('OPERATING_VOLTAGE_STATUS'), { v: 2, ts: 4000, s: 0 });
  await until(() => device.getCapabilityValue('measure_voltage') === null);
  assert.equal(device.getCapabilityValue('measure_battery'), null);
  await env.publish(swdm.topic('LOW_BAT'), { v: true, ts: 4000, s: 0 });
  await until(() => device.getCapabilityValue('alarm_battery') === true);
  assert.equal(device.getCapabilityValue('measure_battery'), 10);
  assert.deepEqual(env.triggers, []);
  await env.publish(swdm.topic('STATE'), { v: 1, ts: 5000, s: 0 });
  await until(() => env.triggers.length === 1);
});

test('SWDM shares one client with all models and reconnects after an outage without replaying missed contact edges', async t => {
  const env = await setup(t, SwdmDriver);
  for (const [topic, pv] of Object.entries({ ...values, ...slo.values, ...stho.values, ...swdm.values, ...ps.values, ...sci.values })) {
    await env.publish(topic, pv);
  }
  const contact = await addSwdm(env);
  const others = [];
  for (const [DriverClass, DeviceClass, fixture] of [
    [Driver, Device, { serial, points }], [SloDriver, SloDevice, slo], [SthoDriver, SthoDevice, stho],
    [PsDriver, PsDevice, ps], [SciDriver, SciDevice, sci],
  ]) {
    const driver = new DriverClass();
    driver.homey = env.homey;
    const device = new DeviceClass(env.homey, driver,
      { id: `fixture-ccu:${fixture.serial}`, serial: fixture.serial, connectionId: 'fixture-ccu' }, { points: fixture.points });
    driver.devices = [device];
    await driver.onInit();
    await device.onInit();
    others.push(device);
  }
  await until(() => others.every(device => device.getAvailable()));
  const connection = env.app.connections.get('fixture-ccu');
  assert.equal(connection.watchers.size, 6);
  assert.equal(Object.keys(env.broker.clients).length, 1);
  connection.retryMin = connection.delay = 30;
  connection.retryMax = 60;
  for (const client of Object.values(env.broker.clients)) client.close();
  await until(() => !contact.getAvailable() && others.every(device => !device.getAvailable()));
  assert.equal(contact.describe().reason, 'device.bridge_offline');
  assert.equal(contact.describe().datapoints.every(point => !point.current), true);
  await env.publish(swdm.topic('STATE'), { v: 1, ts: 3000, s: 0 });
  await until(() => contact.getAvailable() && others.every(device => device.getAvailable())
    && contact.getCapabilityValue('alarm_contact') === true);
  await Promise.all([contact.updates, ...others.map(device => device.updates)]);
  assert.deepEqual(env.triggers, []);
  await Promise.all([0, 1].map(v => env.publish(swdm.topic('STATE'), { v, ts: 4000, s: 0 })));
  await until(() => env.triggers.length === 2);
  assert.deepEqual(env.triggers.map(trigger => trigger.args[1].state), [false, true]);
  await contact.onDeleted();
  assert.equal(connection.closed, false);
  assert.equal(connection.watchers.size, 5);
  assert.ok(env.events.some(event => event.name === 'srh_removed' && event.data === contact.getData().id));
  await env.publish(slo.topic('CURRENT_ILLUMINATION'), { v: 30, ts: 5000, s: 0 });
  await until(() => env.triggers.length === 3);
  await Promise.all(others.map(device => device.onDeleted()));
  assert.equal(connection.closed, true);
  assert.equal(connection.retryTimer, null);
});

test('SWDM connection edits, rename and shutdown preserve identity, publish diagnostics and clean up clients', async t => {
  const env = await setup(t, SwdmDriver);
  const device = await addSwdm(env);
  const data = { ...device.getData() };
  const saved = await env.app.saveConnection({ ...env.config, id: 'fixture-ccu' });
  assert.equal(saved.found, 7);
  await until(() => device.getAvailable());
  await device.updates;
  assert.deepEqual(device.getData(), data);
  assert.deepEqual(env.triggers, []);
  const events = env.events.length;
  await device.onRenamed();
  assert.equal(env.events.length, events + 1);
  await assert.rejects(env.app.deleteConnection('fixture-ccu'), /errors.in_use/);
  const connection = env.app.connections.get('fixture-ccu');
  await device.onUninit();
  assert.equal(env.app.devices.size, 0);
  assert.equal(connection.closed, true);
  assert.equal(connection.watchers.size, 0);
  await env.app.deleteConnection('fixture-ccu');
});

test('SWDM deletion stops pending and queued transitions; missing stored state reports the localized error', async t => {
  const env = await setup(t, SwdmDriver);
  const device = await addSwdm(env);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  t.after(release);
  let writing = false;
  const write = device.setCapabilityValue.bind(device);
  device.setCapabilityValue = async (capability, value) => {
    if (capability === 'alarm_contact') { writing = true; await gate; }
    await write(capability, value);
  };
  await Promise.all([1, 0, 1].map(v => env.publish(swdm.topic('STATE'), { v, ts: 2000, s: 0 })));
  await until(() => writing);
  const deletion = device.onDeleted();
  release();
  await deletion;
  await device.restartConnection();
  assert.deepEqual(env.triggers, []);
  assert.equal(env.app.devices.size, 0);
  assert.equal(env.app.connections.get('fixture-ccu').closed, true);
  const incomplete = new SwdmDevice(env.homey, env.driver, device.getData(), { points: [] });
  await incomplete.onInit();
  assert.equal(incomplete.getAvailable(), false);
  assert.equal(incomplete.describe().reason, 'errors.no_contact');
  await incomplete.onDeleted();
});

async function addSci(env, metadata = sci.points) {
  const device = new SciDevice(env.homey, env.driver,
    { id: `fixture-ccu:${sci.serial}`, serial: sci.serial, connectionId: 'fixture-ccu' }, { points: metadata });
  env.driver.devices = [device];
  await device.onInit();
  await until(() => device.getAvailable());
  await device.updates;
  return device;
}

test('SCI publishes independent tamper alarms and diagnostics without inventing contact changes', async t => {
  const env = await setup(t, SciDriver);
  const device = await addSci(env);
  assert.equal(device.model.id, 'HmIP-SCI');
  assert.deepEqual([...device.capabilities.keys()], require('../drivers/HmIP-SCI/driver.compose.json').capabilities);
  for (const [v, ts] of [[true, 2000], [false, 2000], [true, 2000]]) {
    await env.publish(sci.topic('SABOTAGE'), { v, ts, s: 0 }, { retain: false });
    await until(() => device.getCapabilityValue('alarm_tamper') === v);
    await device.updates;
    assert.equal(device.getAvailable(), true);
    assert.equal(device.getCapabilityValue('alarm_contact'), false);
    assert.equal(device.describe().capabilities.alarm_tamper, v);
  }
  for (const pv of [{ v: 'false', ts: 3000, s: 0 }, { v: true, ts: 3001, s: 64 }]) {
    await env.publish(sci.topic('SABOTAGE'), pv);
    await until(() => pv.s === 0 ? device.state.invalid.has(sci.topic('SABOTAGE'))
      : device.state.values.get(sci.topic('SABOTAGE'))?.ts === pv.ts);
    await device.updates;
    assert.equal(device.getCapabilityValue('alarm_tamper'), null);
    assert.equal(device.getAvailable(), true);
  }
  await env.publish(sci.topic('SABOTAGE'), { v: false, ts: 3002, s: 0 });
  await until(() => device.getCapabilityValue('alarm_tamper') === false);
  assert.deepEqual(env.triggers, []);
  const live = env.events.filter(event => event.name === 'srh_device').at(-1).data;
  assert.equal(live.model, 'HmIP-SCI');
  assert.equal(live.datapoints.length, sci.points.length);
});

for (const type of ['STRING', 'FLOAT', 'ACTION']) {
  test(`SCI pairing excludes unusable ${type} contact metadata`, async t => {
    const env = await setup(t, SciDriver, { handler: (req, res) => {
      const mask = new URL(req.url, 'http://fixture').searchParams.get('~path');
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(mask === '/device/*'
        ? [{ '~path': `/device/${sci.serial}`, type: 'HmIP-SCI' }]
        : sci.metadata.map(point => point.id === 'STATE' ? { ...point, type } : point)));
    } });
    const handlers = new Map();
    await env.driver.onPair({ setHandler: (name, handler) => handlers.set(name, handler) });
    await handlers.get('select_connection')('fixture-ccu');
    assert.deepEqual(await handlers.get('list_devices')(), []);
  });
}

for (const type of ['BOOL', 'ENUM']) {
  test(`SCI ${type} MQTT bursts preserve every short true-false-true edge through slow writes and a delayed snapshot`, async t => {
    const env = await setup(t, SciDriver);
    for (const [topic, pv] of Object.entries(sci.values)) {
      await env.publish(topic, topic === sci.topic('STATE') && type === 'BOOL' ? { ...pv, v: false } : pv);
    }
    const connection = env.app.getConnection('fixture-ccu');
    const snapshot = connection.veap.snapshot.bind(connection.veap);
    let releaseSnapshot;
    const snapshotGate = new Promise(resolve => { releaseSnapshot = resolve; });
    t.after(releaseSnapshot);
    let snapshotWaiting = false;
    connection.veap.snapshot = async points => {
      const result = await snapshot(points);
      snapshotWaiting = true;
      await snapshotGate;
      return result;
    };
    const metadata = sci.points.map(point => point.id === 'STATE' ? { ...point, type } : point);
    const device = await addSci(env, metadata);
    await until(() => snapshotWaiting);
    assert.deepEqual(env.triggers, []);
    const writes = [];
    const write = device.setCapabilityValue.bind(device);
    let releaseWrite;
    const writeGate = new Promise(resolve => { releaseWrite = resolve; });
    t.after(releaseWrite);
    let writing = false;
    device.setCapabilityValue = async (capability, value) => {
      if (capability === 'alarm_contact') {
        writing = true;
        if (!writes.length) await writeGate;
        writes.push(value);
      }
      await write(capability, value);
    };
    const expected = Array.from({ length: 41 }, (_, index) => index % 2 === 0);
    // No waiting between reports or timestamp increments: all arrive behind the first pending write.
    await Promise.all(expected.map(value => env.publish(sci.topic('STATE'), {
      v: type === 'BOOL' ? value : Number(value), ts: 1000, s: 0,
    })));
    await until(() => writing);
    assert.deepEqual(writes, []);
    assert.deepEqual(env.triggers, []);
    assert.equal(device.getCapabilityValue('alarm_contact'), false);
    releaseWrite();
    await until(() => env.triggers.length === expected.length);
    await device.updates;
    assert.deepEqual(writes, expected);
    assert.deepEqual(env.triggers.map(trigger => trigger.args[1].state), expected);
    assert.equal(env.triggers.every(trigger => trigger.id === 'HmIP-SCI-changed'), true);
    releaseSnapshot();
    await until(() => device.state.diagnostics().every(point => point.current));
    // Enqueue a newer same-value report after the old snapshot to also check write suppression.
    await env.publish(sci.topic('STATE'), { v: type === 'BOOL' ? true : 1, ts: 2000, s: 0 });
    await until(() => device.state.values.get(sci.topic('STATE'))?.ts === 2000);
    await device.updates;
    assert.deepEqual(writes, expected);
    assert.equal(device.getCapabilityValue('alarm_contact'), true);
    assert.equal(env.triggers.length, expected.length);
    const updates = env.events.filter(event => event.name === 'srh_device' && event.data.model === 'HmIP-SCI');
    assert.ok(updates.length >= expected.length);
    assert.equal(device.describe().datapoints.length, sci.points.length);
  });
}

test('SCI waits for Flow completion, handles a rejected trigger and still reports subsequent closing/opening edges', async t => {
  const env = await setup(t, SciDriver);
  const device = await addSci(env);
  const trigger = env.driver.changed.trigger;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  t.after(release);
  env.driver.changed.trigger = async (...args) => {
    await trigger(...args);
    if (args[1].state === true && env.triggers.length === 1) {
      await gate;
      throw new Error('Synthetic Flow failure');
    }
  };
  await Promise.all([1, 0, 1].map(v => env.publish(sci.topic('STATE'), { v, ts: 2000, s: 0 })));
  await until(() => env.triggers.length === 1);
  assert.equal(device.getCapabilityValue('alarm_contact'), true);
  release();
  await until(() => env.triggers.length === 3);
  await device.updates;
  assert.deepEqual(env.triggers.map(trigger => trigger.args[1].state), [true, false, true]);
  assert.equal(device.getAvailable(), true);
});

test('SCI clears invalid state and optional values, distinguishes faults and does not invent changes on recovery', async t => {
  const env = await setup(t, SciDriver);
  const device = await addSci(env);
  assert.equal(device.getCapabilityValue('measure_battery'), 80);
  assert.equal(device.getCapabilityValue('measure_voltage'), 2.85);
  assert.equal(device.describe().capabilities.alarm_contact, false);
  assert.equal(device.getCapabilityValue('alarm_battery'), false);
  assert.equal(device.hasCapability('alarm_tamper'), true);
  assert.equal(device.getCapabilityValue('alarm_tamper'), false);
  assert.equal(device.getCapabilityValue('measure_signal_strength'), -63);
  await env.publish(sci.topic('STATE'), { v: 'false', ts: 2000, s: 0 });
  await until(() => device.getCapabilityValue('alarm_contact') === null && !device.getAvailable());
  assert.equal(device.describe().reason, 'device.state_missing');
  await env.publish(sci.topic('STATE'), { v: 1, ts: 2001, s: 0 });
  await until(() => device.getAvailable());
  await env.publish(sci.topic('UNREACH'), { v: true, ts: 3000, s: 0 });
  await until(() => device.describe().reason === 'device.unreachable');
  await env.publish(sci.topic('STATE'), { v: 0, ts: 3000, s: 0 });
  await until(() => device.getCapabilityValue('alarm_contact') === false);
  await env.publish(sci.topic('ERROR_CODE'), { v: 7, ts: 3000, s: 0 });
  await env.publish(sci.topic('UNREACH'), { v: false, ts: 3001, s: 0 });
  await until(() => device.describe().reason === 'device.fault');
  assert.equal(device.describe().errorCode, 7);
  await env.publish(sci.topic('ERROR_CODE'), { v: 0, ts: 3001, s: 0 });
  await until(() => device.getAvailable());
  await env.publish(sci.topic('OPERATING_VOLTAGE_STATUS'), { v: 2, ts: 4000, s: 0 });
  await until(() => device.getCapabilityValue('measure_voltage') === null);
  assert.equal(device.getCapabilityValue('measure_battery'), null);
  await env.publish(sci.topic('LOW_BAT'), { v: true, ts: 4000, s: 0 });
  await until(() => device.getCapabilityValue('alarm_battery') === true);
  assert.equal(device.getCapabilityValue('measure_battery'), 10);
  assert.deepEqual(env.triggers, []);
  await env.publish(sci.topic('STATE'), { v: 1, ts: 5000, s: 0 });
  await until(() => env.triggers.length === 1);
});

test('SCI shares one client with all models and reconnects after an outage without replaying missed contact edges', async t => {
  const env = await setup(t, SciDriver);
  for (const [topic, pv] of Object.entries({ ...values, ...slo.values, ...stho.values, ...swdm.values, ...ps.values, ...sci.values })) {
    await env.publish(topic, pv);
  }
  const contact = await addSci(env);
  const others = [];
  for (const [DriverClass, DeviceClass, fixture] of [
    [Driver, Device, { serial, points }], [SloDriver, SloDevice, slo], [SthoDriver, SthoDevice, stho],
    [PsDriver, PsDevice, ps], [SwdmDriver, SwdmDevice, swdm],
  ]) {
    const driver = new DriverClass();
    driver.homey = env.homey;
    const device = new DeviceClass(env.homey, driver,
      { id: `fixture-ccu:${fixture.serial}`, serial: fixture.serial, connectionId: 'fixture-ccu' }, { points: fixture.points });
    driver.devices = [device];
    await driver.onInit();
    await device.onInit();
    others.push(device);
  }
  await until(() => others.every(device => device.getAvailable()));
  const connection = env.app.connections.get('fixture-ccu');
  assert.equal(connection.watchers.size, 6);
  assert.equal(Object.keys(env.broker.clients).length, 1);
  connection.retryMin = connection.delay = 30;
  connection.retryMax = 60;
  for (const client of Object.values(env.broker.clients)) client.close();
  await until(() => !contact.getAvailable() && others.every(device => !device.getAvailable()));
  assert.equal(contact.describe().reason, 'device.bridge_offline');
  assert.equal(contact.describe().datapoints.every(point => !point.current), true);
  await env.publish(sci.topic('STATE'), { v: 1, ts: 3000, s: 0 });
  await until(() => contact.getAvailable() && others.every(device => device.getAvailable())
    && contact.getCapabilityValue('alarm_contact') === true);
  await Promise.all([contact.updates, ...others.map(device => device.updates)]);
  assert.deepEqual(env.triggers, []);
  await Promise.all([0, 1].map(v => env.publish(sci.topic('STATE'), { v, ts: 4000, s: 0 })));
  await until(() => env.triggers.length === 2);
  assert.deepEqual(env.triggers.map(trigger => trigger.args[1].state), [false, true]);
  await contact.onDeleted();
  assert.equal(connection.closed, false);
  assert.equal(connection.watchers.size, 5);
  assert.ok(env.events.some(event => event.name === 'srh_removed' && event.data === contact.getData().id));
  await env.publish(slo.topic('CURRENT_ILLUMINATION'), { v: 30, ts: 5000, s: 0 });
  await until(() => env.triggers.length === 3);
  await Promise.all(others.map(device => device.onDeleted()));
  assert.equal(connection.closed, true);
  assert.equal(connection.retryTimer, null);
});

test('SCI connection edits, rename and shutdown preserve identity, publish diagnostics and clean up clients', async t => {
  const env = await setup(t, SciDriver);
  const device = await addSci(env);
  const data = { ...device.getData() };
  const saved = await env.app.saveConnection({ ...env.config, id: 'fixture-ccu' });
  assert.equal(saved.found, 7);
  await until(() => device.getAvailable());
  await device.updates;
  assert.deepEqual(device.getData(), data);
  assert.deepEqual(env.triggers, []);
  const events = env.events.length;
  await device.onRenamed();
  assert.equal(env.events.length, events + 1);
  await assert.rejects(env.app.deleteConnection('fixture-ccu'), /errors.in_use/);
  const connection = env.app.connections.get('fixture-ccu');
  await device.onUninit();
  assert.equal(env.app.devices.size, 0);
  assert.equal(connection.closed, true);
  assert.equal(connection.watchers.size, 0);
  await env.app.deleteConnection('fixture-ccu');
});

test('SCI deletion stops pending and queued transitions; missing stored state reports the localized error', async t => {
  const env = await setup(t, SciDriver);
  const device = await addSci(env);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  t.after(release);
  let writing = false;
  const write = device.setCapabilityValue.bind(device);
  device.setCapabilityValue = async (capability, value) => {
    if (capability === 'alarm_contact') { writing = true; await gate; }
    await write(capability, value);
  };
  await Promise.all([1, 0, 1].map(v => env.publish(sci.topic('STATE'), { v, ts: 2000, s: 0 })));
  await until(() => writing);
  const deletion = device.onDeleted();
  release();
  await deletion;
  await device.restartConnection();
  assert.deepEqual(env.triggers, []);
  assert.equal(env.app.devices.size, 0);
  assert.equal(env.app.connections.get('fixture-ccu').closed, true);
  const incomplete = new SciDevice(env.homey, env.driver, device.getData(), { points: [] });
  await incomplete.onInit();
  assert.equal(incomplete.getAvailable(), false);
  assert.equal(incomplete.describe().reason, 'errors.no_contact');
  await incomplete.onDeleted();
});

test('SCI pairing filters models, requires STATE, skips existing pairings and stores no credentials', async t => {
  const { driver, requests } = await setup(t, SciDriver);
  const handlers = new Map();
  await driver.onPair({ setHandler: (name, handler) => handlers.set(name, handler) });
  await assert.rejects(handlers.get('list_devices')(), /errors.connection_missing/);
  assert.deepEqual((await handlers.get('connections')()).map(({ id, name }) => ({ id, name })),
    [{ id: 'fixture-ccu', name: 'Fixture CCU' }]);
  await handlers.get('select_connection')('fixture-ccu');
  const result = await handlers.get('list_devices')();
  assert.equal(result.length, 1);
  assert.equal(result[0].name, 'Test contact interface');
  assert.deepEqual(result[0].data,
    { id: `fixture-ccu:${sci.serial}`, connectionId: 'fixture-ccu', serial: sci.serial });
  assert.deepEqual(result[0].store.points, sci.points);
  assert.equal(requests.some(request => [serial, slo.serial, stho.serial].some(id => request.url.includes(id))), false);
  assert.equal(/password|username|mqttUrl|restUrl/.test(JSON.stringify(result)), false);
  driver.devices = [{ getData: () => result[0].data }];
  assert.deepEqual(await handlers.get('list_devices')(), []);
  const incomplete = await setup(t, SciDriver, { handler: (req, res) => {
    const mask = new URL(req.url, 'http://fixture').searchParams.get('~path');
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(mask === '/device/*'
      ? [{ '~path': `/device/${sci.serial}`, type: 'HmIP-SCI' }]
      : sci.metadata.filter(point => point.id !== 'STATE')));
  } });
  const otherHandlers = new Map();
  await incomplete.driver.onPair({ setHandler: (name, handler) => otherHandlers.set(name, handler) });
  await otherHandlers.get('select_connection')('fixture-ccu');
  assert.deepEqual(await otherHandlers.get('list_devices')(), []);
});

test('WRC6 pairing filters models, requires six usable buttons, preserves identity and excludes credentials', async t => {
  const env = await setup(t, Wrc6Driver);
  const handlers = new Map();
  await env.driver.onPair({ setHandler: (name, handler) => handlers.set(name, handler) });
  await assert.rejects(handlers.get('list_devices')(), /errors.connection_missing/);
  await handlers.get('select_connection')('fixture-ccu');
  const result = await handlers.get('list_devices')();
  assert.equal(result.length, 1);
  assert.equal(result[0].name, 'Test wall remote');
  assert.deepEqual(result[0].data,
    { id: `fixture-ccu:${wrc6.serial}`, connectionId: 'fixture-ccu', serial: wrc6.serial });
  assert.deepEqual(result[0].store.points, wrc6.points);
  assert.equal(/password|username|mqttUrl|restUrl/.test(JSON.stringify(result)), false);
  env.driver.devices = [{ getData: () => result[0].data }];
  assert.deepEqual(await handlers.get('list_devices')(), []);
  let metadata = wrc6.metadata;
  const incomplete = await setup(t, Wrc6Driver, { handler: (req, res) => {
    const mask = new URL(req.url, 'http://fixture').searchParams.get('~path');
    res.end(JSON.stringify(mask === '/device/*'
      ? [{ '~path': `/device/${wrc6.serial}`, type: 'HmIP-WRC6' }] : metadata));
  } });
  const otherHandlers = new Map();
  await incomplete.driver.onPair({ setHandler: (name, handler) => otherHandlers.set(name, handler) });
  await otherHandlers.get('select_connection')('fixture-ccu');
  for (const patch of [null, { type: 'INTEGER' }, { operations: 1 }]) {
    metadata = wrc6.metadata.flatMap(point => point['~path'].includes('/6/')
      ? patch ? [{ ...point, ...patch }] : [] : [point]);
    assert.deepEqual(await otherHandlers.get('list_devices')(), []);
  }
});

test('WRC6 initializes health without presses, suppresses retained events and selects the button on all Flow cards', async t => {
  const env = await setup(t, Wrc6Driver);
  for (const [topic, pv] of Object.entries(wrc6.values)) {
    await env.publish(topic, topic.includes('/PRESS_') ? { ...pv, v: true } : pv);
  }
  const device = await addWrc6(env);
  assert.deepEqual([...device.capabilities.keys()], require('../drivers/HmIP-WRC6/driver.compose.json').capabilities);
  assert.equal(device.getCapabilityValue('measure_battery'), 80);
  assert.equal(device.getCapabilityValue('measure_signal_strength'), -63);
  assert.deepEqual(env.triggers, []);
  const definitions = require('../drivers/HmIP-WRC6/driver.flow.compose.json').triggers;
  for (let button = 1; button <= 6; button++) {
    for (const [id, press] of Object.entries(require('../drivers/HmIP-WRC6/state').PRESSES)) {
      await env.publish(wrc6.topic(id, String(button)), { v: true, ts: 2000, s: 0 }, { retain: false });
      const count = (button - 1) * 4 + Object.keys(require('../drivers/HmIP-WRC6/state').PRESSES).indexOf(id) + 1;
      await until(() => env.triggers.length === count);
      const trigger = env.triggers.at(-1);
      assert.equal(trigger.id, `HmIP-WRC6-${press}`);
      assert.deepEqual(trigger.args, [device, { button }, { button }]);
      const listener = env.listeners.get(trigger.id);
      for (let selected = 1; selected <= 6; selected++) {
        assert.equal(await listener({ button: String(selected) }, { button }), selected === button);
      }
      assert.equal(definitions.find(card => card.id === trigger.id).args[0].values[button - 1].id, String(button));
    }
  }
  assert.equal(device.describe().datapoints.length, wrc6.points.length);
  assert.equal(device.describe().model, 'HmIP-WRC6');
  assert.ok(env.events.some(event => event.name === 'srh_device' && event.data.model === 'HmIP-WRC6'));
  await until(() => env.requests.some(request => request.body));
  const reads = env.requests.flatMap(request => request.body?.readPaths || []);
  assert.equal(reads.some(path => /PRESS_|INSTALL_TEST/.test(path)), false);
  assert.ok(reads.some(path => path.endsWith('/UNREACH')));
});

test('WRC6 preserves equal-timestamp repeated presses behind slow Flows and delayed snapshots and handles rejected triggers', async t => {
  const env = await setup(t, Wrc6Driver);
  for (const [topic, pv] of Object.entries(wrc6.values)) await env.publish(topic, pv);
  const connection = env.app.getConnection('fixture-ccu');
  const snapshot = connection.veap.snapshot.bind(connection.veap);
  let releaseSnapshot;
  const snapshotGate = new Promise(resolve => { releaseSnapshot = resolve; });
  t.after(releaseSnapshot);
  let waiting = false;
  connection.veap.snapshot = async points => {
    const result = await snapshot(points);
    waiting = true;
    await snapshotGate;
    return result;
  };
  const device = await addWrc6(env);
  await until(() => waiting);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  t.after(release);
  const card = env.driver.presses.get('short');
  const trigger = card.trigger;
  card.trigger = async (...args) => {
    assert.equal(device.getAvailable(), true);
    await trigger(...args);
    if (env.triggers.length === 1) { await gate; throw new Error('Synthetic Flow failure'); }
  };
  const expected = Array.from({ length: 61 }, (_, index) => index % 6 + 1);
  await Promise.all(expected.map(button => env.publish(wrc6.topic('PRESS_SHORT', String(button)),
    { v: true, ts: 1000, s: 0 }, { retain: false })));
  await until(() => env.triggers.length === 1);
  release();
  await until(() => env.triggers.length === expected.length);
  await device.updates;
  assert.deepEqual(env.triggers.map(trigger => trigger.args[1].button), expected);
  releaseSnapshot();
  await env.publish(wrc6.topic('LOW_BAT'), { v: true, ts: 2000, s: 0 });
  await until(() => device.getCapabilityValue('alarm_battery') === true);
  assert.equal(device.getCapabilityValue('measure_battery'), 10);
  assert.equal(env.triggers.length, expected.length);
  for (const pv of [{ v: false, ts: 2000, s: 0 }, { v: 'true', ts: 2000, s: 0 }, { v: true, ts: 2000, s: 64 }]) {
    await env.publish(wrc6.topic('PRESS_SHORT', '1'), pv, { retain: false });
  }
  await until(() => device.state.values.get(wrc6.topic('PRESS_SHORT', '1'))?.s === 64);
  await device.updates;
  assert.equal(env.triggers.length, expected.length);
});

test('WRC6 shares connections with all sensors, suppresses outage/reconnect replay and cleans up independently', async t => {
  const env = await setup(t, Wrc6Driver);
  const remote = await addWrc6(env);
  const others = [];
  for (const [DriverClass, DeviceClass, fixture] of [
    [Driver, Device, { serial, points }], [SloDriver, SloDevice, slo], [SthoDriver, SthoDevice, stho],
    [PsDriver, PsDevice, ps], [SwdmDriver, SwdmDevice, swdm], [SciDriver, SciDevice, sci],
  ]) {
    const driver = new DriverClass();
    driver.homey = env.homey;
    driver.devices = [];
    await driver.onInit();
    const device = new DeviceClass(env.homey, driver,
      { id: `fixture-ccu:${fixture.serial}`, serial: fixture.serial, connectionId: 'fixture-ccu' }, { points: fixture.points });
    driver.devices = [device];
    await device.onInit();
    others.push(device);
  }
  await until(() => others.every(device => device.getAvailable()));
  const connection = env.app.getConnection('fixture-ccu');
  assert.equal(connection.watchers.size, 7);
  assert.equal(Object.keys(env.broker.clients).length, 1);
  connection.retryMin = connection.delay = 30;
  connection.retryMax = 60;
  for (const client of Object.values(env.broker.clients)) client.close();
  await until(() => !remote.getAvailable() && others.every(device => !device.getAvailable()));
  assert.equal(remote.describe().reason, 'device.bridge_offline');
  assert.equal(remote.describe().datapoints.every(point => !point.current), true);
  await env.publish(wrc6.topic('PRESS_SHORT', '1'), { v: true, ts: 3000, s: 0 });
  await until(() => remote.getAvailable() && others.every(device => device.getAvailable()));
  await remote.updates;
  assert.deepEqual(env.triggers, []);
  await env.publish(wrc6.topic('PRESS_SHORT', '1'), { v: true, ts: 3000, s: 0 }, { retain: false });
  await until(() => env.triggers.length === 1);
  const data = { ...remote.getData() };
  assert.equal((await env.app.saveConnection({ ...env.config, id: 'fixture-ccu' })).found, 7);
  await until(() => remote.getAvailable() && others.every(device => device.getAvailable()));
  await remote.updates;
  assert.deepEqual(remote.getData(), data);
  assert.equal(env.triggers.length, 1);
  const current = env.app.getConnection('fixture-ccu');
  await remote.onRenamed();
  await remote.onDeleted();
  assert.equal(current.closed, false);
  assert.equal(current.watchers.size, 6);
  assert.ok(env.events.some(event => event.name === 'srh_removed' && event.data === data.id));
  await Promise.all(others.map(device => device.onUninit()));
  assert.equal(current.closed, true);
  assert.equal(current.retryTimer, null);
});

test('WRC6 deletion cancels queued presses and missing stored button metadata reports the localized error', async t => {
  const env = await setup(t, Wrc6Driver);
  const device = await addWrc6(env);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  t.after(release);
  const card = env.driver.presses.get('long');
  const trigger = card.trigger;
  card.trigger = async (...args) => { await trigger(...args); await gate; };
  await Promise.all([1, 2, 3].map(button => env.publish(wrc6.topic('PRESS_LONG', String(button)),
    { v: true, ts: 2000, s: 0 }, { retain: false })));
  await until(() => env.triggers.length === 1);
  const deletion = device.onDeleted();
  release();
  await deletion;
  await device.restartConnection();
  assert.equal(env.triggers.length, 1);
  assert.equal(env.app.devices.size, 0);
  const incomplete = new Wrc6Device(env.homey, env.driver, device.getData(), { points: [] });
  await incomplete.onInit();
  assert.equal(incomplete.getAvailable(), false);
  assert.equal(incomplete.describe().reason, 'errors.no_buttons');
  await incomplete.onDeleted();
});
