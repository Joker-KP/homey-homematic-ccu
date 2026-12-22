'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { SthoState, MEASUREMENTS } = require('../../../drivers/HmIP-STHO-A/state');
const { points, values, topic } = require('../../fixtures/stho');

function initialized(metadata = points) {
  const state = new SthoState(metadata);
  state.connect();
  for (const point of metadata) state.accept(point.topic, values[point.topic], { retained: true });
  return state;
}

test('STHO restores native climate values, two-AA battery estimate, voltage, RSSI and every diagnostic point', () => {
  const state = initialized();
  assert.equal(state.availability(), null);
  assert.deepEqual(state.capabilities(), {
    measure_temperature: -5.3, measure_humidity: 67, measure_battery: 80,
    alarm_battery: false, measure_voltage: 2.85, measure_signal_strength: -63,
  });
  assert.equal(state.diagnostics().length, points.length);
  assert.equal(state.diagnostics().find(point => point.id === 'TEMPERATURE_OUT_OF_RANGE').pv.v, false);
  for (const id of Object.keys(MEASUREMENTS)) {
    assert.throws(() => new SthoState(points.filter(point => point.id !== id)), /errors.no_climate/);
  }
});

test('STHO accepts zero and measurement limits, rejects malformed or out-of-range values and clears affected capabilities', () => {
  const state = initialized();
  let ts = 2000;
  for (const [id, capability, limits, invalid] of [
    ['ACTUAL_TEMPERATURE', 'measure_temperature', [-20, 0, 55], [-20.1, 55.1]],
    ['HUMIDITY', 'measure_humidity', [0, 99], [-1, 100, 50.5]],
  ]) {
    for (const v of limits) {
      assert.deepEqual(state.accept(topic(id), { v, ts: ++ts, s: 0 }), { changed: null });
      assert.equal(state.capabilities()[capability], v);
      assert.equal(state.availability(), null);
    }
    for (const pv of [null, {}, { v: 1, ts: -1, s: 0 }, { v: 1, ts: 1.5, s: 0 },
      { v: 1, ts: ++ts, s: -1 }, { v: null, ts: ++ts, s: 100 },
      ...[...invalid, '1', true, null, NaN, Infinity].map(v => ({ v, ts: ++ts, s: 0 }))]) {
      state.accept(topic(id), pv);
      assert.equal(state.capabilities()[capability], null);
      assert.equal(state.availability(), 'device.state_missing');
      const other = id === 'HUMIDITY' ? 'measure_temperature' : 'measure_humidity';
      assert.notEqual(state.capabilities()[other], null);
    }
    state.accept(topic(id), { v: limits[0], ts: ++ts, s: 0 });
  }
});

test('STHO status and quality gate each matching reading independently, including voltage', () => {
  let ts = 2000;
  for (const [id, capability] of [...Object.entries(MEASUREMENTS), ['OPERATING_VOLTAGE', 'measure_voltage']]) {
    const state = initialized();
    const baseline = state.capabilities()[capability];
    for (const v of [1, 2, 3, '0', null]) {
      state.accept(topic(`${id}_STATUS`), { v, ts: ++ts, s: 0 });
      assert.equal(state.capabilities()[capability], null);
      if (id === 'OPERATING_VOLTAGE') {
        assert.equal(state.capabilities().measure_battery, null);
        assert.equal(state.availability(), null);
      } else assert.equal(state.availability(), 'device.state_missing');
    }
    state.accept(topic(`${id}_STATUS`), { v: 0, ts: ++ts, s: 100 });
    assert.equal(state.capabilities()[capability], null);
    state.accept(topic(`${id}_STATUS`), { v: 0, ts: ++ts, s: 0 });
    assert.equal(state.capabilities()[capability], baseline);
    assert.equal(state.availability(), null);
  }
});

test('STHO initialization requires discovered statuses and health; absent optional points remain unknown', () => {
  const state = new SthoState(points);
  state.connect();
  for (const id of Object.keys(MEASUREMENTS)) state.accept(topic(id), values[topic(id)]);
  assert.equal(state.availability(), 'device.state_missing');
  for (const id of ['UNREACH', 'ERROR_CODE', 'ACTUAL_TEMPERATURE_STATUS', 'HUMIDITY_STATUS']) {
    state.accept(topic(id), values[topic(id)]);
  }
  assert.equal(state.availability(), null);
  const minimal = initialized(points.filter(point => Object.hasOwn(MEASUREMENTS, point.id)));
  assert.equal(minimal.availability(), null);
  for (const capability of ['alarm_battery', 'measure_battery', 'measure_voltage', 'measure_signal_strength']) {
    assert.equal(minimal.capabilities()[capability], null);
  }
});

test('STHO chooses measurements by metadata and only uses status flags from the matching channel', () => {
  const measurements = points.filter(point => Object.hasOwn(MEASUREMENTS, point.id));
  const status = points.find(point => point.id === 'ACTUAL_TEMPERATURE_STATUS');
  const foreign = { ...status, channel: '1', topic: status.topic.replace('/3/', '/1/') };
  const extraMeasurement = { ...measurements[0], channel: '8', topic: measurements[0].topic.replace('/3/', '/8/') };
  const state = new SthoState([extraMeasurement, foreign, ...measurements, status]);
  state.connect();
  state.accept(foreign.topic, { v: 2, ts: 1000, s: 0 });
  for (const point of [...measurements, status]) state.accept(point.topic, values[point.topic]);
  state.accept(extraMeasurement.topic, { v: 40, ts: 2000, s: 0 });
  assert.equal(state.capabilities().measure_temperature, -5.3);
  assert.equal(state.availability(), null);
  const unrelated = initialized([...measurements, foreign]);
  unrelated.accept(foreign.topic, { v: 2, ts: 2000, s: 0 });
  assert.equal(unrelated.capabilities().measure_temperature, -5.3);
  assert.equal(unrelated.availability(), null);
});

test('STHO battery estimates clamp, low battery caps at 10%, and invalid optional reports clear values', () => {
  const state = initialized();
  let ts = 2000;
  for (const [v, expected] of [[0, 0], [2.4, 20], [3, 100], [3.2, 100]]) {
    state.accept(topic('OPERATING_VOLTAGE'), { v, ts: ++ts, s: 0 });
    assert.equal(state.capabilities().measure_battery, expected);
  }
  state.accept(topic('LOW_BAT'), { v: true, ts: ++ts, s: 0 });
  assert.equal(state.capabilities().alarm_battery, true);
  assert.equal(state.capabilities().measure_battery, 10);
  for (const v of [-1, 6, '2.8']) {
    state.accept(topic('OPERATING_VOLTAGE'), { v, ts: ++ts, s: 0 });
    assert.equal(state.capabilities().measure_voltage, null);
    assert.equal(state.capabilities().measure_battery, 10);
  }
  state.accept(topic('LOW_BAT'), { v: 'false', ts: ++ts, s: 0 });
  assert.equal(state.capabilities().alarm_battery, null);
  assert.equal(state.capabilities().measure_battery, null);
  for (const [v, expected] of [[63, -63], [193, -63], [-193, -63], [-70, -70], [0, null], [256, null]]) {
    state.accept(topic('RSSI_DEVICE'), { v, ts: ++ts, s: 0 });
    assert.equal(state.capabilities().measure_signal_strength, expected);
  }
});

test('STHO faults, reachability and broker outages remain distinct and reconnect needs fresh state', () => {
  const state = initialized();
  state.accept(topic('UNREACH'), { v: true, ts: 2000, s: 0 });
  assert.equal(state.availability(), 'device.unreachable');
  state.accept(topic('ERROR_CODE'), { v: 7, ts: 2000, s: 0 });
  state.accept(topic('UNREACH'), { v: false, ts: 2001, s: 0 });
  assert.equal(state.availability(), 'device.fault');
  for (const [id, v] of [['ERROR_CODE', -1], ['ERROR_CODE', '7'], ['UNREACH', 0]]) {
    state.accept(topic(id), { v, ts: 2002, s: 0 });
    assert.equal(state.availability(), 'device.state_missing');
  }
  state.disconnect();
  assert.equal(state.availability(), 'device.bridge_offline');
  assert.equal(state.diagnostics().every(point => !point.current), true);
  state.connect();
  assert.equal(state.availability(), 'device.fault');
  assert.equal(state.faultCode(), 7);
  assert.equal(state.capabilities().measure_temperature, null);
  for (const point of points) state.accept(point.topic, values[point.topic], { snapshot: true });
  assert.equal(state.availability(), null);
});

test('STHO ignores stale reports, duplicates and delayed snapshots; retained/live reports never synthesize custom changes', () => {
  const state = initialized();
  const target = topic('ACTUAL_TEMPERATURE');
  assert.deepEqual(state.accept(target, { v: 0, ts: 2000, s: 0 }), { changed: null });
  assert.equal(state.accept(target, { v: 1, ts: 1999, s: 0 }), null);
  assert.equal(state.accept(target, { v: 1, ts: 2000, s: 0 }, { duplicate: true }), null);
  assert.equal(state.accept(target, { v: 1, ts: 2000, s: 0 }, { snapshot: true }), null);
  assert.equal(state.accept(target, undefined, { snapshot: true }), null);
  assert.equal(state.capabilities().measure_temperature, 0);
  let ts = 3000;
  for (const flags of [{}, { retained: true }, { snapshot: true }]) {
    assert.deepEqual(state.accept(target, { v: 2, ts: ++ts, s: 0 }, flags), { changed: null });
  }
  assert.equal(state.capabilities().measure_temperature, 2);
});
