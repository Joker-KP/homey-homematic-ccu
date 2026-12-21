'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { fixtures, until } = require('./helpers');
const { points, serial, values, topic } = require('./fixtures/srh');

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
  async setCapabilityValue(key, value) {
    await new Promise(resolve => setTimeout(resolve, 1));
    this.capabilities.set(key, value);
  }
  async setUnavailable(reason) { this.available = false; this.unavailableReason = reason; }
  async setAvailable() { this.available = true; }
  error() {}
}

class MockDriver {
  getDevices() { return this.devices; }
  error() {}
}

const originalLoad = Module._load;
let App, Driver, Device;
try {
  Module._load = function (id, ...args) {
    if (id === 'homey') return { App: class { log() {} error() {} }, Driver: MockDriver, Device: MockDevice };
    return originalLoad.call(this, id, ...args);
  };
  App = require('../app');
  Driver = require('../drivers/HmIP-SRH/driver');
  Device = require('../drivers/HmIP-SRH/device');
} finally { Module._load = originalLoad; }

async function setup(t) {
  const fixture = await fixtures(t);
  const settings = new Map([['ccu_jack_connections', [{ ...fixture.config, id: 'fixture-ccu' }]]]);
  const listeners = new Map();
  const triggers = [];
  const homey = {
    __: key => key,
    settings: { get: key => settings.get(key), set: (key, value) => settings.set(key, value) },
    api: { realtime: async () => {} },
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
        triggers.push({ id, args });
      },
    });
  }
  const app = new App();
  app.homey = homey;
  homey.app = app;
  await app.onInit();
  const driver = new Driver();
  driver.homey = homey;
  driver.devices = [];
  await driver.onInit();
  t.after(() => app.onUninit());
  return { ...fixture, app, driver, homey, triggers, listeners };
}

test('pairing discovers only unpaired HmIP-SRH and stores metadata without credentials', async t => {
  const { driver } = await setup(t);
  const handlers = new Map();
  await driver.onPair({ setHandler: (name, handler) => handlers.set(name, handler) });
  const connections = await handlers.get('connections')();
  assert.deepEqual(connections, [{ id: 'fixture-ccu', name: 'Fixture CCU' }]);
  await handlers.get('select_connection')('fixture-ccu');
  const result = await handlers.get('list_devices')();
  assert.equal(result.length, 1);
  assert.equal(result[0].data.id, `fixture-ccu:${serial}`);
  assert.deepEqual(result[0].store.points, points);
  assert.equal(JSON.stringify(result).includes('password'), false);
  driver.devices = [{ getData: () => result[0].data }];
  assert.deepEqual(await handlers.get('list_devices')(), []);
});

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
  ['pl', 'Czujnik zgłasza błąd. Kod błędu: '],
  ['en', 'The sensor reports a device error. Error code: '],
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
