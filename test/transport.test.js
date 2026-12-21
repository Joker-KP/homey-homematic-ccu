'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { normalizeConfig, publicConfig } = require('../lib/ccu-jack/config');
const VeapClient = require('../lib/ccu-jack/veap');
const JackConnection = require('../lib/ccu-jack/connection');
const { SrhState } = require('../lib/srh-state');
const { points, serial, topic, values } = require('./fixtures/srh');
const { fixtures, until } = require('./helpers');
const slo = require('./fixtures/slo');
const stho = require('./fixtures/stho');

test('discover supported models, filter each driver, derive topics and read a bounded snapshot', async t => {
  const { config, requests } = await fixtures(t);
  config.username = 'fixture-user';
  config.password = 'fixture-password';
  const client = new VeapClient(config);
  assert.deepEqual(await client.discover(), [
    { serial, name: 'Test window' }, { serial: slo.serial, name: 'Test light sensor' },
    { serial: stho.serial, name: 'Test outdoor sensor' },
  ]);
  assert.deepEqual(await client.discover('HmIP-SRH'), [{ serial, name: 'Test window' }]);
  assert.deepEqual(await client.discover('HmIP-SLO'), [{ serial: slo.serial, name: 'Test light sensor' }]);
  assert.deepEqual(await client.discover('HmIP-STHO-A'), [{ serial: stho.serial, name: 'Test outdoor sensor' }]);
  assert.deepEqual(await client.datapoints(stho.serial), stho.points);
  assert.deepEqual(await client.datapoints(slo.serial), slo.points);
  assert.deepEqual(await client.datapoints(serial), points);
  assert.equal((await client.snapshot(points)).length, points.length);
  assert.equal(requests.every(request => request.auth === `Basic ${Buffer.from('fixture-user:fixture-password').toString('base64')}`), true);
  assert.throws(() => normalizeConfig({ ...config, restUrl: 'http://user:password@fixture' }), /errors.config/);
  assert.throws(() => normalizeConfig({ ...config, mqttUrl: 'https://fixture' }), /errors.config/);
  assert.throws(() => normalizeConfig({ ...config, ca: 'not a certificate' }), /errors.certificate/);
  assert.equal(publicConfig(config).hasPassword, true);
  assert.equal(Object.hasOwn(publicConfig(config), 'password'), false);
});

test('HTTP authentication failures, malformed responses, stalled bodies and size limits reject safely', async t => {
  const { config } = await fixtures(t, { handler: (req, res) => {
    if (req.url === '/auth') { res.statusCode = 401; res.end('secret error detail'); }
    else if (req.url === '/invalid') res.end('not JSON');
    else if (req.url === '/large') res.end('x'.repeat(1024));
    else { res.writeHead(200); res.write('{'); }
  } });
  const client = new VeapClient(config, { timeout: 50, maxBytes: 100 });
  await assert.rejects(client.request('/auth'), /errors.auth/);
  await assert.rejects(client.request('/invalid'), /errors.response/);
  await assert.rejects(client.request('/large'), /errors.response/);
  await assert.rejects(client.request('/stall'), /errors.http_timeout/);
});

test('real MQTT retained initialization, rapid updates, outages and resubscription preserve state without replay', async t => {
  const fixture = await fixtures(t);
  for (const [topic, pv] of Object.entries(values)) await fixture.publish(topic, pv);
  const state = new SrhState(points);
  const changes = [];
  let starts = 0;
  const connection = new JackConnection(fixture.config, { retryMin: 20, retryMax: 80 });
  t.after(() => connection.close());
  connection.watch(serial, points, {
    onStart: () => { starts++; state.connect(); },
    onOffline: () => state.disconnect(),
    onData: (topic, pv, flags) => {
      const result = state.accept(topic, pv, flags);
      if (result?.changed !== null && result?.changed !== undefined) changes.push(result.changed);
    },
  });
  await until(() => state.availability() === null);
  assert.deepEqual(changes, []);
  for (const [v, ts] of [[2, 2000], [1, 2000], [0, 2001]]) await fixture.publish(topic('STATE'), { v, ts, s: 0 });
  await until(() => changes.length === 3);
  assert.deepEqual(changes, ['2', '1', '0']);
  for (const client of Object.values(fixture.broker.clients)) client.close();
  await until(() => !state.connected);
  await fixture.publish(topic('STATE'), { v: 2, ts: 3000, s: 0 });
  await until(() => starts >= 2 && state.availability() === null && state.value('STATE') === 2);
  assert.deepEqual(changes, ['2', '1', '0']);
  await fixture.publish(topic('STATE'), { v: 1, ts: 4000, s: 0 });
  await until(() => changes.length === 4);
  assert.equal(changes[3], '1');
});

test('one MQTT client serves multiple sensors and closes after the final watcher is removed', async t => {
  const { config, broker } = await fixtures(t);
  const connection = new JackConnection(config);
  t.after(() => connection.close());
  const handlers = { onStart() {}, onData() {}, onOffline() {} };
  const stop1 = connection.watch(serial, points, handlers);
  // A second fixture serial uses the same discovered datapoints only to exercise ownership.
  const stop2 = connection.watch('TESTSRH002', points, handlers);
  await until(() => connection.connected);
  assert.equal(Object.keys(broker.clients).length, 1);
  stop1();
  assert.equal(connection.closed, false);
  stop2();
  assert.equal(connection.closed, true);
  assert.equal(connection.retryTimer, null);
});

test('MQTT authentication failures are rejected and temporary test clients are closed', async t => {
  const { config } = await fixtures(t, { brokerOptions: {
    authenticate(client, username, password, callback) { callback(null, username === 'allowed'); },
  } });
  const connection = new JackConnection(config, { timeout: 500 });
  await assert.rejects(connection.probe(), /errors.mqtt/);
  assert.equal(connection.closed, true);
});

test('denied MQTT subscriptions mark the device offline and stop cleanly', async t => {
  const { config } = await fixtures(t, { brokerOptions: {
    authorizeSubscribe(client, subscription, callback) { callback(null, null); },
  } });
  const connection = new JackConnection(config, { retryMin: 500, timeout: 500 });
  t.after(() => connection.close());
  const problems = [];
  let offline = 0;
  connection.on('problem', key => problems.push(key));
  connection.watch(serial, points, {
    onStart() {}, onData() {}, onOffline() { offline++; },
  });
  await until(() => problems.length > 0);
  assert.equal(problems[0], 'errors.subscribe');
  assert.ok(offline > 0);
  connection.close();
  assert.equal(connection.retryTimer, null);
});
