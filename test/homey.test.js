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
