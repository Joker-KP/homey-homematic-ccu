'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { SrhState, validPV, rssi } = require('../lib/srh-state');
const { points, values, topic } = require('./fixtures/srh');

function initialized() {
  const state = new SrhState(points);
  state.connect();
  for (const [topic, pv] of Object.entries(values)) {
    assert.equal(state.accept(topic, pv, { retained: true }).changed, null);
  }
  return state;
}

test('retained startup state exposes all native capabilities without a change trigger', () => {
  const state = initialized();
  assert.equal(state.availability(), null);
  assert.deepEqual(state.capabilities(), {
    homematic_rhs_state: '0', alarm_tamper: false, alarm_battery: false,
    measure_voltage: 1.4, measure_battery: 84,
    measure_signal_strength: -63, 'measure_signal_strength.ccu': -67,
  });
  assert.equal(state.diagnostics().length, points.length);
  assert.equal(state.diagnostics().find(point => point.id === 'CONFIG_PENDING').pv.v, false);
});

test('rapid live transitions, including the same timestamp, stay distinct; repeated and old reports do not trigger', () => {
  const state = initialized();
  for (const [v, ts] of [[2, 2000], [1, 2000], [0, 2001]]) {
    assert.equal(state.accept(topic('STATE'), { v, ts, s: 0 }).changed, String(v));
  }
  assert.equal(state.accept(topic('STATE'), { v: 0, ts: 3000, s: 0 }).changed, null);
  assert.equal(state.accept(topic('STATE'), { v: 2, ts: 2999, s: 0 }), null);
  assert.equal(state.accept(topic('STATE'), { v: 2, ts: 3000, s: 0 }, { duplicate: true }), null);
  assert.equal(state.value('STATE'), 0);
});

test('disconnect, restart and reconnect snapshots cannot replay a physical change', () => {
  const state = initialized();
  state.disconnect();
  assert.equal(state.availability(), 'device.bridge_offline');
  assert.equal(state.diagnostics().every(point => !point.current), true);
  state.connect();
  assert.equal(state.availability(), 'device.state_missing');
  assert.equal(state.accept(topic('STATE'), { v: 2, ts: 2000, s: 0 }).changed, null);
  for (const id of ['UNREACH', 'ERROR_CODE']) state.accept(topic(id), { ...values[topic(id)], ts: 2000 }, { retained: true });
  assert.equal(state.availability(), null);
  assert.equal(state.accept(topic('STATE'), { v: 1, ts: 3000, s: 0 }).changed, '1');
});

test('REST snapshots never overwrite newer live values or trigger changes', () => {
  const state = initialized();
  state.accept(topic('STATE'), { v: 2, ts: 2000, s: 0 });
  assert.equal(state.accept(topic('STATE'), { v: 0, ts: 2000, s: 0 }, { retained: true, snapshot: true }), null);
  assert.equal(state.accept(topic('STATE'), { v: 0, ts: 1999, s: 0 }, { retained: true, snapshot: true }), null);
  assert.equal(state.value('STATE'), 2);
  assert.equal(state.accept(topic('STATE'), undefined, { retained: true, snapshot: true }), null);
  assert.equal(state.availability(), null);
});

test('invalid payloads, wrong types, absent health and bad process status do not become valid readings', () => {
  const state = initialized();
  for (const invalid of [null, {}, { v: 4, ts: 3000, s: 0 }, { v: '2', ts: 3000, s: 0 }]) {
    assert.equal(state.accept(topic('STATE'), invalid).changed, null);
    assert.equal(state.availability(), 'device.state_missing');
  }
  state.accept(topic('STATE'), { v: null, ts: 3001, s: 64 });
  assert.equal(state.availability(), 'device.state_missing');
  state.accept(topic('STATE'), { v: 1, ts: 3002, s: 0 });
  assert.equal(state.availability(), null);
  const boolean = points.find(point => point.id === 'LOW_BAT');
  assert.equal(validPV({ v: 'true', ts: 1, s: 0 }, boolean), false);
  assert.equal(validPV({ v: false, ts: NaN, s: 0 }, boolean), false);
});

test('explicit device faults remain separate from MQTT connectivity and recover on valid data', () => {
  const state = initialized();
  state.accept(topic('UNREACH'), { v: true, ts: 2000, s: 0 });
  assert.equal(state.availability(), 'device.unreachable');
  assert.equal(state.accept(topic('STATE'), { v: 2, ts: 2000, s: 0 }).changed, null);
  state.accept(topic('ERROR_CODE'), { v: 7, ts: 2000, s: 0 });
  state.accept(topic('UNREACH'), { v: false, ts: 3000, s: 0 });
  assert.equal(state.availability(), 'device.fault');
  state.accept(topic('ERROR_CODE'), { v: 0, ts: 3000, s: 0 });
  assert.equal(state.availability(), null);
  state.accept(topic('LOW_BAT'), { v: true, ts: 2000, s: 0 });
  assert.equal(state.capabilities().measure_battery, 10);
  assert.equal(state.capabilities().alarm_battery, true);
  state.accept(topic('SABOTAGE'), { v: true, ts: 2000, s: 0 });
  assert.equal(state.capabilities().alarm_tamper, true);
});

test('RSSI encodings and battery bounds preserve valid zero values and reject impossible values', () => {
  assert.equal(rssi(67), -67);
  assert.equal(rssi(189), -67);
  assert.equal(rssi(-189), -67);
  assert.equal(rssi(0), null);
  const state = initialized();
  state.accept(topic('OPERATING_VOLTAGE'), { v: 0, ts: 2000, s: 0 });
  assert.equal(state.capabilities().measure_voltage, 0);
  assert.equal(state.capabilities().measure_battery, 0);
  state.accept(topic('OPERATING_VOLTAGE'), { v: 9, ts: 3000, s: 0 });
  assert.equal(Object.hasOwn(state.capabilities(), 'measure_voltage'), false);
});
