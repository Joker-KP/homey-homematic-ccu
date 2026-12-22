'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { normalizeConfig, publicConfig } = require('../lib/ccu-jack/config');
const VeapClient = require('../lib/ccu-jack/veap');
const JackConnection = require('../lib/ccu-jack/connection');
const { SrhState } = require('../drivers/HmIP-SRH/state');
const { SwdmState } = require('../drivers/HmIP-SWDM-2/state');
const { points, serial, topic, values } = require('./fixtures/srh');
const { fixtures, until } = require('./helpers');
const slo = require('./fixtures/slo');
const stho = require('./fixtures/stho');
const swdm = require('./fixtures/swdm');
const ps = require('./fixtures/ps');
const sci = require('./fixtures/sci');
const wrc6 = require('./fixtures/wrc6');
const immediateSnapshots = { snapshotGrace: 0, snapshotInterval: 0 };

test('discover supported models, filter each driver, derive topics and read a bounded snapshot', async t => {
  const { config, requests } = await fixtures(t);
  config.username = 'fixture-user';
  config.password = 'fixture-password';
  const client = new VeapClient(config);
  assert.deepEqual(await client.discover(), [
    { serial, name: 'Test window' }, { serial: slo.serial, name: 'Test light sensor' },
    { serial: stho.serial, name: 'Test outdoor sensor' },
    { serial: swdm.serial, name: 'Test magnetic contact' },
    { serial: ps.serial, name: 'Test plug' },
    { serial: sci.serial, name: 'Test contact interface' },
    { serial: wrc6.serial, name: 'Test wall remote' },
  ]);
  assert.deepEqual(await client.discover('HmIP-SRH'), [{ serial, name: 'Test window' }]);
  assert.deepEqual(await client.discover('HmIP-SLO'), [{ serial: slo.serial, name: 'Test light sensor' }]);
  assert.deepEqual(await client.discover('HmIP-STHO-A'), [{ serial: stho.serial, name: 'Test outdoor sensor' }]);
  assert.deepEqual(await client.discover('HmIP-SWDM-2'), [{ serial: swdm.serial, name: 'Test magnetic contact' }]);
  assert.deepEqual(await client.discover('HmIP-PS-2'), [{ serial: ps.serial, name: 'Test plug' }]);
  assert.deepEqual(await client.discover('HmIP-SCI'), [{ serial: sci.serial, name: 'Test contact interface' }]);
  assert.deepEqual(await client.discover('HmIP-WRC6'), [{ serial: wrc6.serial, name: 'Test wall remote' }]);
  assert.deepEqual(await client.datapoints(wrc6.serial), wrc6.points);
  assert.deepEqual(await client.datapoints(sci.serial), sci.points);
  assert.deepEqual(await client.datapoints(ps.serial), ps.points);
  assert.deepEqual(await client.datapoints(swdm.serial), swdm.points);
  assert.deepEqual(await client.datapoints(stho.serial), stho.points);
  assert.deepEqual(await client.datapoints(slo.serial), slo.points);
  assert.deepEqual(await client.datapoints(serial), points);
  assert.deepEqual(await client.snapshot(points), points.filter(point => point.id !== 'INSTALL_TEST')
    .map(point => ({ topic: point.topic, pv: values[point.topic] })));
  assert.equal(requests.every(request => request.auth === `Basic ${Buffer.from('fixture-user:fixture-password').toString('base64')}`), true);
  assert.throws(() => normalizeConfig({ ...config, restUrl: 'http://user:password@fixture' }), /errors.config/);
  assert.throws(() => normalizeConfig({ ...config, mqttUrl: 'https://fixture' }), /errors.config/);
  assert.throws(() => normalizeConfig({ ...config, ca: 'not a certificate' }), /errors.certificate/);
  assert.equal(publicConfig(config).hasPassword, true);
  assert.equal(Object.hasOwn(publicConfig(config), 'password'), false);
});

test('PS-2 discovery includes canonical and 9YM hardware types and excludes different plug models', async t => {
  const inventory = [
    { '~path': '/device/PLUG001', type: 'HmIP-PS-2', title: 'Plug one' },
    { '~path': '/device/PLUG002', type: 'HmIP-PS-2 9YM', title: 'Plug two' },
    { '~path': '/device/PLUG003', type: 'HmIP-PS-2 9YM', title: 'Plug three' },
    { '~path': `/device/${slo.serial}`, type: 'HmIP-SLO', title: 'Light' },
    ...['HmIP-PS', 'HmIP-PSM', 'HmIP-PSM-2 QHJ', 'HmIP-PS-20', 'HmIP-PS-2-A', 'HmIP-PS-2 9YM EXTRA']
      .map((type, index) => ({ '~path': `/device/OTHER${index}`, type })),
  ];
  const { config } = await fixtures(t, { handler: (req, res) => res.end(JSON.stringify(inventory)) });
  const client = new VeapClient(config);
  const plugs = [
    { serial: 'PLUG001', name: 'Plug one' },
    { serial: 'PLUG002', name: 'Plug two' },
    { serial: 'PLUG003', name: 'Plug three' },
  ];
  assert.deepEqual(await client.discover('HmIP-PS-2'), plugs);
  assert.deepEqual(await client.discover(), [...plugs, { serial: slo.serial, name: 'Light' }]);
  assert.deepEqual(await client.discover(['HmIP-PS-2', 'HmIP-SLO']), [...plugs, { serial: slo.serial, name: 'Light' }]);
  assert.deepEqual(await client.discover('HmIP-SLO'), [{ serial: slo.serial, name: 'Light' }]);
  assert.deepEqual(await client.discover('HmIP-SRH'), []);
});

test('snapshots skip INSTALL_TEST, actions and non-readable points while preserving response/topic alignment', async t => {
  const point = (id, type, operations) => ({
    id, type, operations, path: `/device/${serial}/0/${id}`, topic: `device/status/${serial}/0/${id}`,
  });
  const metadata = [
    point('LOW_BAT', 'BOOL', 5),
    point('INSTALL_TEST', 'BOOL', 7),
    point('PRESS_SHORT', 'ACTION', 7),
    point('EVENT_ONLY', 'BOOL', 4),
    point('WRITE_ONLY', 'FLOAT', 2),
    point('STATE', 'BOOL', 7),
    point('LEGACY', 'INTEGER', undefined),
    point('NO_ACCESS', 'BOOL', 0),
  ];
  const expected = [metadata[0], metadata[5], metadata[6]];
  const readings = [false, true, 0].map(v => ({ v, ts: 1000, s: 0 }));
  const bodies = [];
  let malformed = false;
  const { config } = await fixtures(t, { handler: async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    bodies.push(JSON.parse(Buffer.concat(chunks).toString()));
    const readResults = (malformed ? metadata : readings).map(pv => ({ pv }));
    res.end(JSON.stringify({ readResults }));
  } });
  const client = new VeapClient(config);
  assert.deepEqual(await client.snapshot(metadata), expected.map((point, index) => ({ topic: point.topic, pv: readings[index] })));
  assert.deepEqual(bodies[0], { readPaths: expected.map(point => point.path), writePVs: [] });
  malformed = true;
  await assert.rejects(client.snapshot(metadata), /errors.response/);
});

test('empty or wholly excluded snapshots perform no HTTP request, including legacy INSTALL_TEST metadata', async () => {
  const client = new VeapClient({});
  client.request = async () => { throw new Error('Unexpected HTTP request'); };
  assert.deepEqual(await client.snapshot([]), []);
  assert.deepEqual(await client.snapshot([
    { id: 'INSTALL_TEST', type: 'BOOL' },
    { id: 'INSTALL_TEST', type: 'ACTION', operations: 7 },
    { id: 'PRESS_LONG', type: 'ACTION' },
    { id: 'PRESS_SHORT', type: 'BOOL', operations: 4 },
    { id: 'COMMAND', type: 'BOOL', operations: 2 },
  ]), []);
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

test('VEAP switch writes preserve Boolean false and require per-entry acknowledgement without exposing server details', async t => {
  let reply = { writeErrors: [null], readResults: [] };
  let status = 200;
  const bodies = [];
  const { config } = await fixtures(t, { handler: async (req, res) => {
    assert.equal(req.method, 'PUT');
    assert.equal(req.url, '/~exgdata');
    assert.equal(req.headers.authorization, `Basic ${Buffer.from('fixture-user:fixture-password').toString('base64')}`);
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    bodies.push(JSON.parse(Buffer.concat(chunks).toString()));
    res.statusCode = status;
    res.end(JSON.stringify(reply));
  } });
  const client = new VeapClient({ ...config, username: 'fixture-user', password: 'fixture-password' });
  const point = ps.points.find(point => point.channel === '3' && point.id === 'STATE');
  for (const value of [true, false]) {
    await client.writeBoolean(point, value);
    assert.deepEqual(bodies.at(-1), { readPaths: [], writePVs: [{ path: point.path, pv: { v: value } }] });
  }
  for (const invalid of [null, {}, { writeErrors: [] }, { writeErrors: [null, null] }]) {
    reply = invalid;
    await assert.rejects(client.writeBoolean(point, true), /^Error: errors.response$/);
  }
  for (const [error, expected] of [[{ code: 403, message: 'private server detail' }, 'auth'],
    [{ code: 500, message: 'private server detail' }, 'switch_failed'], ['invalid', 'switch_failed']]) {
    reply = { writeErrors: [error] };
    await assert.rejects(client.writeBoolean(point, true), new RegExp(`^Error: errors.${expected}$`));
  }
  status = 401;
  await assert.rejects(client.writeBoolean(point, false), /errors.auth/);
  const count = bodies.length;
  for (const invalid of [{ ...point, operations: 5 }, { ...point, operations: 10 },
    { ...point, type: 'INTEGER' }, { ...point, path: '/sysvar/123' },
    { ...point, path: point.path + '?writepv=true' }]) {
    await assert.rejects(client.writeBoolean(invalid, true), /errors.no_switch/);
  }
  await assert.rejects(client.writeBoolean(point, 'false'), /errors.no_switch/);
  assert.equal(bodies.length, count);
});

test('real MQTT retained initialization, rapid updates, outages and resubscription preserve state without replay', async t => {
  const fixture = await fixtures(t);
  for (const [topic, pv] of Object.entries(values)) await fixture.publish(topic, pv);
  const state = new SrhState(points);
  const changes = [];
  let starts = 0;
  const connection = new JackConnection(fixture.config, { ...immediateSnapshots, retryMin: 20, retryMax: 80 });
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
  const connection = new JackConnection(config, immediateSnapshots);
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

test('MQTT distinguishes first-seen DUP packets from replays, preserves equal-timestamp contact edges and resets on reconnect', async t => {
  const clients = [];
  const connect = () => {
    const client = new EventEmitter();
    client.subscribe = (topics, options, callback) => callback(null, topics.map(topic => ({ topic, qos: 1 })));
    client.end = () => client.emit('close');
    clients.push(client);
    return client;
  };
  const connection = new JackConnection({ mqttUrl: 'mqtt://fixture' }, { ...immediateSnapshots, connect, retryMin: 1, retryMax: 2 });
  t.after(() => connection.close());
  connection.veap.snapshot = async () => swdm.points.map(point => ({ topic: point.topic, pv: swdm.values[point.topic] }));
  const state = new SwdmState(swdm.points);
  const changes = [];
  let deliveries = 0;
  connection.watch(swdm.serial, swdm.points, {
    onStart: () => state.connect(), onOffline: () => state.disconnect(),
    onData: (topic, pv, flags) => {
      deliveries++;
      const result = state.accept(topic, pv, flags);
      if (result && result.changed !== null) changes.push(result.changed);
    },
  });
  clients[0].emit('connect');
  await until(() => state.availability() === null);
  const send = (v, messageId, dup = false, client = clients[0], qos = 1) => client.emit('message',
    swdm.topic('STATE'), Buffer.from(JSON.stringify({ v, ts: 2000, s: 0 })), { messageId, dup, qos, retain: false });
  send(1, 1);
  send(0, 2);
  // DUP alone is not proof of a replay: we have not seen packet ID 3 before.
  send(1, 3, true);
  const before = deliveries;
  send(0, 2, true);
  send(1, 3, true);
  assert.equal(deliveries, before);
  assert.deepEqual(changes, [true, false, true]);
  // Packet ID reuse for new reports, including identical timestamp/value pairs, is valid.
  send(0, 1);
  send(1, 3);
  assert.deepEqual(changes, [true, false, true, false, true]);
  send(0, 4, true);
  send(1, undefined, true, clients[0], 0);
  assert.deepEqual(changes, [true, false, true, false, true, false, true]);
  clients[0].emit('close');
  await until(() => clients.length === 2);
  clients[1].emit('connect');
  await until(() => state.availability() === null);
  assert.equal(state.contact(), false);
  send(1, 1, true, clients[1]);
  assert.equal(state.contact(), true);
  assert.deepEqual(changes, [true, false, true, false, true, false, true, true]);
});

test('WRC6 snapshots never read button actions even with legacy BOOL/readable metadata', async t => {
  const { config, requests } = await fixtures(t);
  const client = new VeapClient(config);
  const metadata = wrc6.points.map(point => point.id.startsWith('PRESS_') ? { ...point, type: 'BOOL', operations: 7 } : point);
  const snapshots = await client.snapshot(metadata);
  const expected = metadata.filter(point => point.channel === '0' && point.id !== 'INSTALL_TEST');
  assert.deepEqual(snapshots.map(value => value.topic), expected.map(point => point.topic));
  assert.deepEqual(requests[0].body, { readPaths: expected.map(point => point.path), writePVs: [] });
});

test('WRC6 MQTT preserves identical live actions and first-seen DUP but suppresses proven packet replays across reconnects', async t => {
  const clients = [];
  const connect = () => {
    const client = new EventEmitter();
    client.subscribe = (topics, options, callback) => callback(null, topics.map(topic => ({ topic, qos: 1 })));
    client.end = () => client.emit('close');
    clients.push(client);
    return client;
  };
  const connection = new JackConnection({ mqttUrl: 'mqtt://fixture' }, { ...immediateSnapshots, connect, retryMin: 1, retryMax: 2 });
  t.after(() => connection.close());
  connection.veap.snapshot = async () => wrc6.points.filter(point => point.channel === '0' && point.id !== 'INSTALL_TEST')
    .map(point => ({ topic: point.topic, pv: wrc6.values[point.topic] }));
  const state = new (require('../drivers/HmIP-WRC6/state').Wrc6State)(wrc6.points);
  const events = [];
  connection.watch(wrc6.serial, wrc6.points, {
    onStart: () => state.connect(), onOffline: () => state.disconnect(),
    onData: (topic, pv, flags) => {
      const result = state.accept(topic, pv, flags);
      if (result?.changed) events.push(result.changed);
    },
  });
  clients[0].emit('connect');
  await until(() => state.availability() === null);
  const send = (messageId, dup = false, client = clients[0], retain = false) => client.emit('message',
    wrc6.topic('PRESS_SHORT', '2'), Buffer.from(JSON.stringify({ v: true, ts: 2000, s: 0 })),
    { messageId, dup, qos: 1, retain });
  send(1);
  send(2);
  send(3, true);
  send(3, true);
  send(2, true);
  assert.equal(events.length, 3);
  send(1);
  assert.equal(events.length, 4);
  send(4, false, clients[0], true);
  assert.equal(events.length, 4);
  clients[0].emit('close');
  await until(() => clients.length === 2);
  clients[1].emit('connect');
  await until(() => state.availability() === null);
  send(1, true, clients[1]);
  assert.equal(events.length, 5);
  assert.equal(events.every(event => event.button === 2 && event.press === 'short'), true);
});
