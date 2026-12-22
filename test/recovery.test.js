'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { setImmediate: flush } = require('node:timers/promises');
const JackConnection = require('../lib/ccu-jack/connection');

function connectionFixture(t, options = {}) {
  const clients = [];
  const subscriptions = [];
  const reads = [];
  const problems = [];
  let active = 0;
  let peak = 0;
  const connect = () => {
    const client = new EventEmitter();
    client.subscribe = (topics, options, done) => {
      subscriptions.push(topics);
      done(null, topics.map(topic => ({ topic, qos: 1 })));
    };
    client.unsubscribe = (topics, done) => done();
    client.end = () => client.emit('close');
    clients.push(client);
    return client;
  };
  const connection = new JackConnection({ mqttUrl: 'mqtt://fixture' }, { connect, ...options });
  connection.on('problem', key => problems.push(key));
  connection.veap.snapshot = points => new Promise((resolve, reject) => {
    peak = Math.max(peak, ++active);
    reads.push({
      points, at: Date.now(),
      finish() {
        active--;
        resolve(points.map(point => ({ topic: point.topic, pv: { v: false, ts: 1000, s: 0 } })));
      },
      fail(error) { active--; reject(error); },
    });
  });
  t.after(() => connection.close());
  const watch = serial => {
    const point = { id: 'STATE', channel: '1', type: 'BOOL',
      topic: `device/status/${serial}/1/STATE`, path: `/device/${serial}/1/STATE` };
    const data = [];
    let starts = 0;
    const stop = connection.watch(serial, [point], {
      onStart() { starts++; }, onOffline() {},
      onData(topic, pv, flags) { data.push({ topic, pv, flags }); },
    });
    return { point, data, stop, get starts() { return starts; } };
  };
  return { connection, clients, subscriptions, reads, problems, watch, get peak() { return peak; } };
}

async function tick(t, milliseconds) {
  t.mock.timers.tick(milliseconds);
  await flush();
}

test('12 devices subscribe immediately, receive MQTT during the default grace and snapshot sequentially one second apart', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const env = connectionFixture(t);
  const devices = Array.from({ length: 12 }, (_, index) => env.watch(`DEVICE${index}`));
  env.clients[0].emit('connect');
  await flush();
  assert.equal(env.subscriptions.length, 12);
  assert.equal(devices.every(device => device.starts === 1), true);
  assert.equal(env.reads.length, 0);
  for (const [v, retain] of [[false, true], [true, false], [false, false]]) {
    env.clients[0].emit('message', devices[0].point.topic, Buffer.from(JSON.stringify({ v, ts: 1000, s: 0 })),
      { retain, qos: 0 });
  }
  assert.deepEqual(devices[0].data.map(report => report.pv.v), [false, true, false]);
  assert.deepEqual(devices[0].data.map(report => report.flags.retained), [true, false, false]);
  await tick(t, 119999);
  assert.equal(env.reads.length, 0);
  await tick(t, 1);
  assert.equal(env.reads.length, 1);
  assert.equal(env.reads[0].at, 120000);
  await tick(t, 5000);
  assert.equal(env.reads.length, 1);
  env.reads[0].finish();
  await flush();
  await tick(t, 999);
  assert.equal(env.reads.length, 1);
  await tick(t, 1);
  assert.equal(env.reads.length, 2);
  assert.equal(env.reads[1].at, 126000);
  for (let index = 1; index < devices.length; index++) {
    assert.equal(env.reads[index].points[0].topic, devices[index].point.topic);
    env.reads[index].finish();
    await flush();
    if (index < devices.length - 1) {
      await tick(t, 1000);
      assert.equal(env.reads.length, index + 2);
    }
  }
  assert.equal(env.peak, 1);
  assert.deepEqual(devices[0].data.at(-1).flags, { retained: true, snapshot: true });
  assert.deepEqual(env.problems, []);
});

test('a disconnect during recovery restarts the full grace and discards queued reads from the old MQTT epoch', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const env = connectionFixture(t);
  const device = env.watch('DEVICE1');
  env.clients[0].emit('connect');
  await flush();
  await tick(t, 60000);
  env.clients[0].emit('close');
  await flush();
  assert.equal(env.connection.connected, false);
  await tick(t, 1000);
  assert.equal(env.clients.length, 2);
  env.clients[1].emit('connect');
  await flush();
  await tick(t, 59000);
  assert.equal(env.reads.length, 0);
  await tick(t, 60999);
  assert.equal(env.reads.length, 0);
  await tick(t, 1);
  assert.equal(env.reads.length, 1);
  assert.equal(env.reads[0].at, 181000);
  env.reads[0].finish();
  await flush();
  assert.equal(device.starts, 2);
  assert.equal(device.data.length, 1);
});

test('late devices share the remaining grace; removed devices and a closed connection cannot issue queued reads or apply late results', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const env = connectionFixture(t);
  const first = env.watch('FIRST');
  const second = env.watch('SECOND');
  env.clients[0].emit('connect');
  await flush();
  await tick(t, 60000);
  first.stop();
  await flush();
  const late = env.watch('LATE');
  await flush();
  assert.equal(env.subscriptions.length, 3);
  await tick(t, 60000);
  assert.equal(env.reads.length, 1);
  assert.equal(env.reads[0].points[0].topic, second.point.topic);
  late.stop();
  second.stop();
  env.reads[0].finish();
  await flush();
  await tick(t, 300000);
  assert.equal(env.reads.length, 1);
  assert.equal(env.connection.closed, true);
  assert.equal([...first.data, ...second.data, ...late.data].length, 0);
  assert.deepEqual(env.problems, []);
});

for (const settleAfterGrace of [false, true]) {
  test(`an obsolete in-flight read settling ${settleAfterGrace ? 'after' : 'before'} the new grace cannot overlap or accelerate recovery`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
    const env = connectionFixture(t, { snapshotGrace: 100, snapshotInterval: 10, retryMin: 1, retryMax: 1 });
    const device = env.watch('DEVICE1');
    env.clients[0].emit('connect');
    await flush();
    await tick(t, 100);
    assert.equal(env.reads.length, 1);
    env.clients[0].emit('close');
    await flush();
    await tick(t, 1);
    env.clients[1].emit('connect');
    await flush();
    if (settleAfterGrace) {
      await tick(t, 200);
      assert.equal(env.reads.length, 1);
    }
    env.reads[0].finish();
    await flush();
    assert.equal(device.data.length, 0);
    await tick(t, settleAfterGrace ? 9 : 99);
    assert.equal(env.reads.length, 1);
    await tick(t, 1);
    assert.equal(env.reads.length, 2);
    assert.equal(env.reads[1].at, settleAfterGrace ? 311 : 201);
    assert.equal(env.peak, 1);
    env.reads[1].finish();
    await flush();
    assert.equal(device.data.length, 1);
  });
}

test('different CCUs have independent recovery queues', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const first = connectionFixture(t);
  const second = connectionFixture(t);
  first.watch('FIRST');
  second.watch('SECOND');
  second.watch('THIRD');
  first.clients[0].emit('connect');
  second.clients[0].emit('connect');
  await flush();
  await tick(t, 120000);
  assert.equal(first.reads.length, 1);
  assert.equal(second.reads.length, 1);
  second.reads[0].finish();
  await flush();
  await tick(t, 1000);
  assert.equal(first.reads.length, 1);
  assert.equal(second.reads.length, 2);
  first.reads[0].finish();
  second.reads[1].finish();
  await flush();
  assert.equal(first.peak, 1);
  assert.equal(second.peak, 1);
});

test('snapshot failures retain the existing reconnect behavior and the next connection observes a new recovery grace', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const env = connectionFixture(t);
  env.watch('FIRST');
  env.watch('SECOND');
  env.clients[0].emit('connect');
  await flush();
  await tick(t, 120000);
  env.reads[0].fail(new Error('errors.http_timeout'));
  await flush();
  assert.equal(env.connection.connected, false);
  assert.deepEqual(env.problems, ['errors.http_timeout']);
  await tick(t, 1000);
  env.clients[1].emit('connect');
  await flush();
  await tick(t, 119999);
  assert.equal(env.reads.length, 1);
  await tick(t, 1);
  assert.equal(env.reads.length, 2);
  env.reads[1].finish();
  await flush();
  env.connection.close();
  await tick(t, 300000);
  assert.equal(env.reads.length, 2);
});
