'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const dgram = require('node:dgram');
const { EventEmitter } = require('node:events');
const { CcuDiscovery, parseReply } = require('../lib/ccu-jack/discovery');
const { normalizeConfig, discoverySuggestion } = require('../lib/ccu-jack/config');

const TYPE = 'eQ3-HmIP-CCU3-App';
const SERIAL = 'TESTCCU001';
const reply = (serial = SERIAL, type = TYPE) => Buffer.concat([
  Buffer.from('028f91c001', 'hex'), Buffer.from(`${type}\0${serial}\0\0\0\0test-firmware\0`),
]);

test('discovery parses only bounded CCU3 replies with valid headers, serials and source addresses', () => {
  assert.deepEqual(parseReply(reply(), '192.0.2.10'), { type: TYPE, serial: SERIAL, address: '192.0.2.10' });
  const invalid = [Buffer.alloc(0), Buffer.alloc(1025), Buffer.from('garbage'),
    reply('', TYPE), reply('bad serial'), reply(SERIAL, 'eQ3-HM-CCU2-App'),
    reply(SERIAL, '<img>'), reply('A'.repeat(65)), reply().subarray(0, 12)];
  const badHeader = reply();
  badHeader[0] = 0xff;
  invalid.push(badHeader);
  for (const message of invalid) assert.equal(parseReply(message, '192.0.2.10'), null);
  for (const address of ['invalid', '::1', '0.0.0.0', '255.255.255.255', '224.0.0.1']) {
    assert.equal(parseReply(reply(), address), null);
  }
});

test('localhost UDP discovery sends the exact probe, shares concurrent scans and deduplicates multiple CCUs', async t => {
  const server = dgram.createSocket('udp4');
  await new Promise(resolve => server.bind(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  let probes = 0;
  server.on('message', (message, remote) => {
    assert.equal(message.toString('hex'), '028f91c0016551332d2a002a0049');
    probes++;
    for (const bytes of [reply(), reply(), reply('TESTCCU002'), Buffer.from('invalid')]) {
      server.send(bytes, remote.port, remote.address);
    }
  });
  const discovery = new CcuDiscovery({ address: '127.0.0.1', bindAddress: '127.0.0.1',
    port: server.address().port, timeout: 100 });
  t.after(() => discovery.close());
  const first = discovery.scan();
  assert.equal(first, discovery.scan());
  assert.deepEqual((await first).map(ccu => ccu.serial), [SERIAL, 'TESTCCU002']);
  assert.equal(probes, 1);
  assert.equal(discovery.active, null);
  await discovery.scan();
  assert.equal(probes, 2);
  const cancelled = new CcuDiscovery({ address: '127.0.0.1', bindAddress: '127.0.0.1',
    port: server.address().port });
  const rejection = assert.rejects(cancelled.scan(), /errors.discovery/);
  cancelled.close();
  await rejection;
  assert.equal(cancelled.active, null);
  assert.equal(probes, 2);
});

function fakeSocket({ bindError, sendError } = {}) {
  const socket = new EventEmitter();
  socket.bind = (port, address, callback) => {
    if (bindError) socket.emit('error', bindError); else callback();
  };
  socket.setBroadcast = () => {};
  socket.send = (message, port, address, callback) => callback(sendError);
  socket.close = callback => { socket.closed = true; socket.emit('close'); callback?.(); };
  return socket;
}

test('discovery timeout, socket failures, cancellation and app shutdown release sockets and permit safe retries', async () => {
  const sockets = [];
  const discovery = new CcuDiscovery({ timeout: 5, createSocket: () => {
    const socket = fakeSocket(); sockets.push(socket); return socket;
  } });
  assert.deepEqual(await discovery.scan(), []);
  assert.equal(sockets[0].closed, true);
  const pending = discovery.scan();
  const rejected = assert.rejects(pending, /errors.discovery/);
  discovery.close();
  await rejected;
  assert.equal(sockets[1].closed, true);
  await assert.rejects(discovery.scan(), /errors.discovery/);
  for (const options of [{ bindError: new Error('private bind details') }, { sendError: new Error('private send details') }]) {
    const socket = fakeSocket(options);
    const failing = new CcuDiscovery({ createSocket: () => socket });
    await assert.rejects(failing.scan(), { message: 'errors.discovery' });
    assert.equal(socket.closed, true);
    assert.equal(failing.active, null);
  }
  const failing = new CcuDiscovery({ createSocket() { throw new Error('private socket details'); } });
  await assert.rejects(failing.scan(), { message: 'errors.discovery' });
  assert.equal(failing.active, null);
});

test('discovery bounds results, rejects unexpected source ports and retains serial/address conflicts for detection', async () => {
  const socket = fakeSocket();
  const discovery = new CcuDiscovery({ timeout: 5, createSocket: () => socket });
  const pending = discovery.scan();
  socket.emit('message', reply('WRONGPORT'), { address: '192.0.2.1', port: 1 });
  socket.emit('message', reply(), { address: '192.0.2.1', port: 43439 });
  socket.emit('message', reply(), { address: '192.0.2.2', port: 43439 });
  for (let i = 0; i < 200; i++) {
    socket.emit('message', reply(`TEST${i}`), { address: '192.0.2.10', port: 43439 });
  }
  const results = await pending;
  assert.equal(results.length, 128);
  assert.equal(results.some(ccu => ccu.serial === 'WRONGPORT'), false);
  assert.equal(results.filter(ccu => ccu.serial === SERIAL).length, 2);
  assert.equal(socket.closed, true);
});

test('discovery suggestions preserve endpoint schemes, custom ports/paths and external brokers without exposing secrets', () => {
  const ccu = { type: TYPE, serial: SERIAL, address: '192.0.2.10' };
  const initial = discoverySuggestion(ccu);
  assert.equal(initial.restUrl, 'https://192.0.2.10:2122');
  assert.equal(initial.mqttUrl, 'mqtts://192.0.2.10:8883');
  const config = { name: 'My CCU', restUrl: 'https://old.local:9443/jack', mqttUrl: 'mqtts://old.local:9883',
    username: 'fixture-user', password: 'fixture-secret', ca: 'fixture-ca' };
  const update = discoverySuggestion(ccu, config);
  assert.equal(update.restUrl, 'https://192.0.2.10:9443/jack');
  assert.equal(update.mqttUrl, 'mqtts://192.0.2.10:9883');
  assert.equal(discoverySuggestion(ccu, { ...config, mqttUrl: 'mqtts://OLD.LOCAL:9883' }).mqttUrl,
    'mqtts://192.0.2.10:9883');
  assert.equal(update.name, 'My CCU');
  for (const key of ['username', 'password', 'ca']) assert.equal(Object.hasOwn(update, key), false);
  assert.equal(discoverySuggestion(ccu, { ...config, mqttUrl: 'mqtt://broker.local:1884' }).mqttUrl,
    'mqtt://broker.local:1884');
  const plain = discoverySuggestion(ccu, { restUrl: 'http://old.local:2121', mqttUrl: 'mqtt://old.local:1883' });
  assert.equal(plain.restUrl, 'http://192.0.2.10:2121');
  assert.equal(plain.mqttUrl, 'mqtt://192.0.2.10:1883');
  assert.equal(normalizeConfig({ ...config, ca: '', ccuSerial: SERIAL }).ccuSerial, SERIAL);
  assert.equal(normalizeConfig({ ...config, ca: '' }).ccuSerial, '');
  assert.throws(() => normalizeConfig({ ...config, ccuSerial: '<invalid>' }), /errors.config/);
});
