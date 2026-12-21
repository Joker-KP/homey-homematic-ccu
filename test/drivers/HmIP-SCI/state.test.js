'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { SciState } = require('../../../drivers/HmIP-SCI/state');
const { points, values, topic } = require('../../fixtures/sci');

function initialized(metadata = points) {
  const state = new SciState(metadata);
  state.connect();
  for (const point of metadata) {
    const pv = { ...values[point.topic] };
    if (point.id === 'STATE' && point.type === 'BOOL') pv.v = false;
    assert.equal(state.accept(point.topic, pv, { retained: true }).changed, null);
  }
  return state;
}

test('SCI tamper is an independent optional Boolean alarm with quality validation', () => {
  const state = initialized();
  let ts = 2000;
  for (const v of [true, false]) {
    assert.equal(state.accept(topic('SABOTAGE'), { v, ts: ++ts, s: 0 }).changed, null);
    assert.equal(state.capabilities().alarm_tamper, v);
    assert.equal(state.capabilities().alarm_contact, false);
    assert.equal(state.availability(), null);
  }
  for (const v of [0, 1, 'false', 'true', null, {}]) {
    state.accept(topic('SABOTAGE'), { v, ts: ++ts, s: 0 });
    assert.equal(state.capabilities().alarm_tamper, null);
    assert.equal(state.availability(), null);
  }
  state.accept(topic('SABOTAGE'), { v: true, ts: ++ts, s: 64 });
  assert.equal(state.capabilities().alarm_tamper, null);
  state.accept(topic('SABOTAGE'), { v: true, ts: ts + 1, s: 0 });
  assert.equal(state.capabilities().alarm_tamper, true);
  assert.equal(state.availability(), null);
  state.disconnect();
  state.connect();
  assert.equal(state.capabilities().alarm_tamper, null);
});

test('SCI selects contact by discovered channel metadata and rejects unusable metadata at pairing', () => {
  const moved = points.map(point => point.id === 'STATE'
    ? { ...point, channel: '7', topic: point.topic.replace('/1/', '/7/') } : point);
  const state = new SciState(moved);
  state.connect();
  const contact = moved.find(point => point.id === 'STATE');
  state.accept(contact.topic, { v: 1, ts: 1000, s: 0 }, { snapshot: true });
  assert.equal(state.contact(), true);
  assert.equal(SciState.supports(moved), true);
  for (const type of ['STRING', 'FLOAT', 'ACTION', undefined]) {
    assert.equal(SciState.supports(points.map(point => point.id === 'STATE' ? { ...point, type } : point)), false);
  }
  assert.equal(SciState.supports(points.filter(point => point.id !== 'STATE')), false);
});

test('SCI restores contact, battery, voltage, RSSI, alarms and all diagnostics without a startup transition', () => {
  const state = initialized();
  assert.equal(state.availability(), null);
  assert.deepEqual(state.capabilities(), {
    alarm_contact: false, alarm_tamper: false, measure_battery: 80, alarm_battery: false,
    measure_voltage: 2.85, measure_signal_strength: -63,
  });
  assert.equal(state.diagnostics().length, points.length);
  assert.equal(state.diagnostics().find(point => point.id === 'DUTY_CYCLE').pv.v, false);
  assert.throws(() => new SciState(points.filter(point => point.id !== 'STATE')), /errors.no_contact/);
  assert.throws(() => new SciState(points.map(point => point.id === 'STATE'
    ? { ...point, type: 'STRING' } : point)), /errors.no_contact/);
});

for (const type of ['BOOL', 'ENUM', 'INTEGER']) {
  test(`SCI ${type} preserves every false/true edge in a long burst with identical timestamps`, () => {
    const metadata = points.map(point => point.id === 'STATE' ? { ...point, type } : point);
    const state = initialized(metadata);
    const changes = Array.from({ length: 101 }, (_, index) => index % 2 === 0);
    for (const expected of changes) {
      const v = type === 'BOOL' ? expected : Number(expected);
      assert.equal(state.accept(topic('STATE'), { v, ts: 2000, s: 0 }).changed, expected);
      assert.equal(state.capabilities().alarm_contact, expected);
    }
    const v = type === 'BOOL' ? true : 1;
    assert.equal(state.accept(topic('STATE'), { v, ts: 2000, s: 0 }).changed, null);
    assert.equal(state.accept(topic('STATE'), { v, ts: 2001, s: 0 }).changed, null);
    assert.equal(state.accept(topic('STATE'), { v: type === 'BOOL' ? false : 0, ts: 1999, s: 0 }), null);
    assert.equal(state.accept(topic('STATE'), { v: type === 'BOOL' ? false : 0, ts: 2001, s: 0 }, { duplicate: true }), null);
    assert.equal(state.contact(), true);
    for (const invalid of ['true', 'false', '0', '1', null, 2, -1, 0.5, NaN, Infinity, {},
      ...(type === 'BOOL' ? [0, 1] : [false, true])]) {
      assert.equal(state.accept(topic('STATE'), { v: invalid, ts: 3000, s: 0 }).changed, null);
      assert.equal(state.capabilities().alarm_contact, null);
      assert.equal(state.availability(), 'device.state_missing');
    }
    assert.equal(state.accept(topic('STATE'), { v, ts: 3001, s: 0 }).changed, null);
    assert.equal(state.availability(), null);
  });
}

test('SCI malformed process values and bad quality clear contact and recover without invented transitions', () => {
  const state = initialized();
  for (const pv of [null, {}, { v: 1, ts: -1, s: 0 }, { v: 1, ts: 1000.5, s: 0 },
    { v: 1, ts: 2000, s: -1 }, { v: null, ts: 2000, s: 64 }]) {
    assert.equal(state.accept(topic('STATE'), pv).changed, null);
    assert.equal(state.capabilities().alarm_contact, null);
    assert.equal(state.availability(), 'device.state_missing');
  }
  assert.equal(state.accept(topic('STATE'), { v: 1, ts: 2001, s: 0 }).changed, null);
  assert.equal(state.accept(topic('STATE'), { v: 0, ts: 2001, s: 0 }).changed, false);
});

test('SCI retained state, delayed snapshots, first live values and reconnects do not trigger custom changes', () => {
  const state = initialized();
  assert.equal(state.accept(topic('STATE'), { v: 1, ts: 2000, s: 0 }, { retained: true }).changed, null);
  assert.equal(state.accept(topic('STATE'), { v: 0, ts: 2000, s: 0 }, { snapshot: true }), null);
  assert.equal(state.accept(topic('STATE'), { v: 0, ts: 1999, s: 0 }, { snapshot: true }), null);
  assert.equal(state.accept(topic('STATE'), undefined, { snapshot: true }), null);
  assert.equal(state.contact(), true);
  state.disconnect();
  assert.equal(state.availability(), 'device.bridge_offline');
  assert.equal(state.diagnostics().every(point => !point.current), true);
  state.connect();
  assert.equal(state.availability(), 'device.state_missing');
  assert.equal(state.accept(topic('STATE'), { v: 0, ts: 1000, s: 0 }).changed, null);
  for (const id of ['UNREACH', 'ERROR_CODE']) state.accept(topic(id), values[topic(id)], { snapshot: true });
  assert.equal(state.availability(), null);
  assert.equal(state.accept(topic('STATE'), { v: 1, ts: 1000, s: 0 }).changed, true);
  assert.equal(state.accept(topic('STATE'), { v: 0, ts: 1000, s: 0 }).changed, false);
});

test('SCI health faults are distinct, must be initialized and recover without replaying unavailable changes', () => {
  const state = initialized();
  state.accept(topic('UNREACH'), { v: true, ts: 2000, s: 0 });
  assert.equal(state.availability(), 'device.unreachable');
  assert.equal(state.accept(topic('STATE'), { v: 1, ts: 2000, s: 0 }).changed, null);
  state.accept(topic('ERROR_CODE'), { v: 7, ts: 2000, s: 0 });
  state.accept(topic('UNREACH'), { v: false, ts: 2001, s: 0 });
  assert.equal(state.availability(), 'device.fault');
  for (const v of [-1, 1.5, '7', null]) {
    state.accept(topic('ERROR_CODE'), { v, ts: 2001, s: 0 });
    assert.equal(state.availability(), 'device.state_missing');
  }
  assert.equal(state.accept(topic('ERROR_CODE'), { v: 0, ts: 2002, s: 0 }).changed, null);
  assert.equal(state.availability(), null);
  state.accept(topic('UNREACH'), { v: 0, ts: 2002, s: 0 });
  assert.equal(state.availability(), 'device.state_missing');
  const initial = new SciState(points);
  initial.connect();
  initial.accept(topic('STATE'), values[topic('STATE')]);
  assert.equal(initial.availability(), 'device.state_missing');
});

test('SCI optional values stay unknown, validate alarms/RSSI and respect per-channel voltage quality', () => {
  const state = initialized();
  let ts = 2000;
  for (const [v, expected] of [[0, 0], [2.4, 20], [3, 100], [3.2, 100]]) {
    state.accept(topic('OPERATING_VOLTAGE'), { v, ts: ++ts, s: 0 });
    assert.equal(state.capabilities().measure_battery, expected);
  }
  state.accept(topic('LOW_BAT'), { v: true, ts: ++ts, s: 0 });
  assert.equal(state.capabilities().measure_battery, 10);
  assert.equal(state.capabilities().alarm_battery, true);
  for (const v of [1, 2, 3, '0', null]) {
    state.accept(topic('OPERATING_VOLTAGE_STATUS'), { v, ts: ++ts, s: 0 });
    assert.equal(state.capabilities().measure_voltage, null);
    assert.equal(state.capabilities().measure_battery, 10);
    assert.equal(state.availability(), null);
  }
  state.accept(topic('OPERATING_VOLTAGE_STATUS'), { v: 0, ts: ++ts, s: 0 });
  for (const v of [-1, 6, '2.8', Infinity]) {
    state.accept(topic('OPERATING_VOLTAGE'), { v, ts: ++ts, s: 0 });
    assert.equal(state.capabilities().measure_voltage, null);
  }
  state.accept(topic('LOW_BAT'), { v: 'false', ts: ++ts, s: 0 });
  assert.equal(state.capabilities().alarm_battery, null);
  assert.equal(state.capabilities().measure_battery, null);
  for (const [v, expected] of [[63, -63], [193, -63], [-193, -63], [-70, -70], [0, null], [256, null]]) {
    state.accept(topic('RSSI_DEVICE'), { v, ts: ++ts, s: 0 });
    assert.equal(state.capabilities().measure_signal_strength, expected);
  }
  const minimal = initialized(points.filter(point => point.id === 'STATE'));
  assert.equal(minimal.availability(), null);
  for (const capability of ['alarm_battery', 'measure_battery', 'measure_voltage', 'measure_signal_strength', 'alarm_tamper']) {
    assert.equal(minimal.capabilities()[capability], null);
  }
  const status = points.find(point => point.id === 'OPERATING_VOLTAGE_STATUS');
  const unrelated = { ...status, channel: '1', topic: status.topic.replace('/0/', '/1/') };
  const other = initialized([...points.filter(point => point.id !== status.id), unrelated]);
  other.accept(unrelated.topic, { v: 2, ts: ts + 1, s: 0 });
  assert.equal(other.capabilities().measure_voltage, 2.85);
});
