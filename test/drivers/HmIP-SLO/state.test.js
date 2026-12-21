'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { SloState, ILLUMINATION } = require('../../../drivers/HmIP-SLO/state');
const { points, values, topic } = require('../../fixtures/slo');

function initialized(metadata = points) {
  const state = new SloState(metadata);
  state.connect();
  for (const point of metadata) {
    assert.equal(state.accept(point.topic, values[point.topic], { retained: true })?.changed, null);
  }
  return state;
}

test('SLO restores all four measurements, including zero, and exposes battery, voltage and normalized RSSI', () => {
  const state = initialized();
  assert.equal(state.availability(), null);
  assert.deepEqual(state.capabilities(), {
    'measure_luminance.current': 0, 'measure_luminance.average': 120.25,
    'measure_luminance.lowest': 0.01, 'measure_luminance.highest': 83860,
    measure_battery: 80, alarm_battery: false, measure_voltage: 2.85, measure_signal_strength: -63,
  });
  assert.equal(state.diagnostics().length, points.length);
  assert.equal(state.diagnostics().find(point => point.id === 'DECISION_VALUE').pv.v, 0);
  assert.throws(() => new SloState(points.filter(point => point.id !== 'HIGHEST_ILLUMINATION')), /errors.no_illumination/);
});

test('every SLO measurement triggers only on valid live changes; repeats, duplicates and snapshots do not trigger', () => {
  const state = initialized();
  for (const [id, metric] of Object.entries(ILLUMINATION)) {
    assert.deepEqual(state.accept(topic(id), { v: 50, ts: 2000, s: 0 }).changed, { metric, value: 50 });
    assert.deepEqual(state.accept(topic(id), { v: 51, ts: 2000, s: 0 }).changed, { metric, value: 51 });
    assert.equal(state.accept(topic(id), { v: 50, ts: 2000, s: 0 }, { duplicate: true }), null);
    assert.equal(state.accept(topic(id), { v: 50, ts: 1999, s: 0 }), null);
    assert.equal(state.accept(topic(id), { v: 51, ts: 3000, s: 0 }).changed, null);
    assert.equal(state.accept(topic(id), { v: 52, ts: 3001, s: 0 }, { retained: true }).changed, null);
    assert.equal(state.accept(topic(id), { v: 53, ts: 3002, s: 0 }, { snapshot: true }).changed, null);
    assert.equal(state.accept(topic(id), { v: -1, ts: 3001, s: 0 }, { snapshot: true }), null);
    assert.equal(state.accept(topic(id), undefined, { snapshot: true }), null);
    assert.equal(state.measurement(id), 53);
  }
});

test('invalid measurement types, negative values, process errors and status flags clear only the affected measurement', () => {
  const state = initialized();
  let ts = 2000;
  for (const invalid of [null, {}, { v: 1, ts: -1, s: 0 }, { v: 1, ts: 1.5, s: 0 },
    ...['1', true, null, NaN, Infinity, -1].map(v => ({ v, ts: ++ts, s: 0 })),
    { v: null, ts: ++ts, s: 100 }]) {
    assert.equal(state.accept(topic('CURRENT_ILLUMINATION'), invalid).changed, null);
    assert.equal(state.capabilities()['measure_luminance.current'], null);
    assert.equal(state.capabilities()['measure_luminance.average'], 120.25);
    assert.equal(state.availability(), null);
  }
  assert.equal(state.accept(topic('CURRENT_ILLUMINATION'), { v: 20, ts: ++ts, s: 0 }).changed, null);
  for (const status of [1, 2, 3, '0', null]) {
    assert.equal(state.accept(topic('CURRENT_ILLUMINATION_STATUS'), { v: status, ts: ++ts, s: 0 }).changed, null);
    assert.equal(state.capabilities()['measure_luminance.current'], null);
    state.accept(topic('CURRENT_ILLUMINATION'), { v: 21, ts: ++ts, s: 0 });
    assert.equal(state.capabilities()['measure_luminance.current'], null);
    assert.equal(state.accept(topic('CURRENT_ILLUMINATION_STATUS'), { v: 0, ts: ++ts, s: 0 }).changed, null);
    assert.equal(state.capabilities()['measure_luminance.current'], 21);
  }
  for (const id of Object.keys(ILLUMINATION)) state.accept(topic(`${id}_STATUS`), { v: 1, ts: ++ts, s: 0 });
  assert.equal(state.availability(), 'device.state_missing');
  state.accept(topic('AVERAGE_ILLUMINATION_STATUS'), { v: 0, ts: ++ts, s: 0 });
  assert.equal(state.availability(), null);
});

test('health and connectivity are distinct; recovery and the first value in a new epoch do not create transitions', () => {
  const state = initialized();
  state.accept(topic('UNREACH'), { v: true, ts: 2000, s: 0 });
  assert.equal(state.availability(), 'device.unreachable');
  assert.equal(state.accept(topic('CURRENT_ILLUMINATION'), { v: 50, ts: 2000, s: 0 }).changed, null);
  state.accept(topic('ERROR_CODE'), { v: 7, ts: 2000, s: 0 });
  state.accept(topic('UNREACH'), { v: false, ts: 3000, s: 0 });
  assert.equal(state.availability(), 'device.fault');
  state.accept(topic('ERROR_CODE'), { v: -1, ts: 3000, s: 0 });
  assert.equal(state.availability(), 'device.state_missing');
  state.accept(topic('ERROR_CODE'), { v: 0, ts: 4000, s: 0 });
  assert.equal(state.availability(), null);
  state.disconnect();
  assert.equal(state.availability(), 'device.bridge_offline');
  assert.equal(state.diagnostics().every(point => !point.current), true);
  state.connect();
  assert.equal(state.availability(), 'device.state_missing');
  for (const id of ['UNREACH', 'ERROR_CODE', 'AVERAGE_ILLUMINATION_STATUS']) {
    state.accept(topic(id), { v: id === 'UNREACH' ? false : 0, ts: 5000, s: 0 }, { retained: true });
  }
  assert.equal(state.accept(topic('AVERAGE_ILLUMINATION'), { v: 100, ts: 5000, s: 0 }).changed, null);
  assert.equal(state.availability(), null);
  assert.deepEqual(state.accept(topic('AVERAGE_ILLUMINATION'), { v: 101, ts: 5001, s: 0 }).changed,
    { metric: 'average', value: 101 });
});

test('battery estimation uses the SLO two-cell range, caps low battery and respects voltage quality', () => {
  const state = initialized();
  let ts = 2000;
  for (const [v, expected] of [[0, 0], [2.4, 20], [3, 100], [3.2, 100]]) {
    state.accept(topic('OPERATING_VOLTAGE'), { v, ts: ++ts, s: 0 });
    assert.equal(state.capabilities().measure_battery, expected);
    assert.equal(state.capabilities().measure_voltage, v);
  }
  state.accept(topic('LOW_BAT'), { v: true, ts: ++ts, s: 0 });
  assert.equal(state.capabilities().alarm_battery, true);
  assert.equal(state.capabilities().measure_battery, 10);
  state.accept(topic('OPERATING_VOLTAGE_STATUS'), { v: 1, ts: ++ts, s: 0 });
  assert.equal(state.capabilities().measure_voltage, null);
  state.accept(topic('LOW_BAT'), { v: false, ts: ++ts, s: 0 });
  assert.equal(state.capabilities().measure_battery, null);
  state.accept(topic('OPERATING_VOLTAGE_STATUS'), { v: 0, ts: ++ts, s: 0 });
  state.accept(topic('OPERATING_VOLTAGE'), { v: 9, ts: ++ts, s: 0 });
  assert.equal(state.capabilities().measure_voltage, null);
  state.accept(topic('RSSI_DEVICE'), { v: 0, ts: ts + 1, s: 0 });
  assert.equal(state.capabilities().measure_signal_strength, null);
});

test('missing optional datapoints remain unknown; statuses on unrelated channels do not gate measurements', () => {
  const measurements = points.filter(point => Object.hasOwn(ILLUMINATION, point.id));
  const state = initialized(measurements);
  assert.equal(state.availability(), null);
  assert.equal(state.capabilities().measure_battery, null);
  assert.equal(state.capabilities().alarm_battery, null);
  assert.equal(state.capabilities().measure_voltage, null);
  assert.equal(state.capabilities().measure_signal_strength, null);
  const foreignStatus = { ...points.find(point => point.id === 'CURRENT_ILLUMINATION_STATUS'),
    channel: '1', topic: 'device/status/TESTSLO001/1/CURRENT_ILLUMINATION_STATUS' };
  const other = new SloState([...measurements, foreignStatus]);
  other.connect();
  other.accept(foreignStatus.topic, { v: 1, ts: 1000, s: 0 });
  other.accept(topic('CURRENT_ILLUMINATION'), { v: 0, ts: 1000, s: 0 });
  assert.equal(other.measurement('CURRENT_ILLUMINATION'), 0);
  assert.equal(other.availability(), null);
});
