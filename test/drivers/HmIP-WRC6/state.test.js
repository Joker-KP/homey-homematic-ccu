'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Wrc6State, PRESSES } = require('../../../drivers/HmIP-WRC6/state');
const { points, values, topic } = require('../../fixtures/wrc6');

function initialized(metadata = points) {
  const state = new Wrc6State(metadata);
  state.connect();
  for (const point of metadata.filter(point => point.channel === '0')) {
    state.accept(point.topic, values[point.topic], { snapshot: true });
  }
  return state;
}

test('WRC6 pairs only metadata with usable short/long events for all six buttons; extensions are optional', () => {
  const required = points.filter(point => !['PRESS_LONG_START', 'PRESS_LONG_RELEASE'].includes(point.id));
  assert.equal(Wrc6State.supports(required), true);
  assert.equal(Wrc6State.supports(points.map(point => point.type === 'ACTION' ? { ...point, type: 'BOOL' } : point)), true);
  assert.equal(Wrc6State.supports(points.map(point => { const legacy = { ...point }; delete legacy.operations; return legacy; })), true);
  for (const channel of ['1', '2', '3', '4', '5', '6']) {
    for (const id of ['PRESS_SHORT', 'PRESS_LONG']) {
      assert.equal(Wrc6State.supports(points.filter(point => point.channel !== channel || point.id !== id)), false);
    }
  }
  for (const patch of [{ type: 'INTEGER' }, { type: 'STRING' }, { type: 'FLOAT' }, { operations: 1 }, { channel: '7' }]) {
    assert.equal(Wrc6State.supports(points.map(point => point.channel === '6' ? { ...point, ...patch } : point)), false);
  }
  assert.throws(() => new Wrc6State([]), /errors.no_buttons/);
});

test('WRC6 becomes available from health without a button baseline and exposes native diagnostics and battery readings', () => {
  const state = initialized();
  assert.equal(state.availability(), null);
  assert.deepEqual(state.capabilities(), {
    measure_battery: 80, alarm_battery: false, measure_voltage: 2.85, measure_signal_strength: -63,
  });
  assert.equal(state.diagnostics().length, points.length);
  assert.equal(state.diagnostics().filter(point => point.current).length, 9);
  assert.equal(state.accept(topic('PRESS_SHORT', '1'), { v: true, ts: 1000, s: 0 }).changed.button, 1);
});

test('WRC6 preserves each live action on every button including repeated true and identical timestamps', () => {
  const state = initialized();
  for (let button = 1; button <= 6; button++) {
    for (const [id, press] of Object.entries(PRESSES)) {
      for (let index = 0; index < 30; index++) {
        assert.deepEqual(state.accept(topic(id, String(button)), { v: true, ts: 2000, s: 0 }).changed, { button, press });
      }
      assert.equal(state.accept(topic(id, String(button)), { v: false, ts: 2000, s: 0 }).changed, null);
    }
  }
});

test('WRC6 ignores retained/snapshot/duplicate, stale, malformed, false and bad-quality actions without suppressing the next live press', () => {
  const state = initialized();
  const key = topic('PRESS_SHORT', '3');
  const pv = { v: true, ts: 2000, s: 0 };
  for (const flags of [{ retained: true }, { snapshot: true }, { duplicate: true }]) {
    const result = state.accept(key, pv, flags);
    assert.equal(result?.changed ?? null, null);
  }
  assert.equal(state.accept(key, { ...pv, ts: 1999 }), null);
  assert.equal(state.accept(key, undefined, { snapshot: true }), null);
  for (const invalid of [null, {}, { ...pv, ts: -1 }, { ...pv, ts: 0.1 }, { ...pv, s: -1 },
    ...[1, 0, 'true', 'false', null, {}, NaN, Infinity].map(v => ({ ...pv, v }))]) {
    assert.equal(state.accept(key, invalid).changed, null);
    assert.equal(state.diagnostics().find(point => point.topic === key).invalid, true);
    assert.equal(state.availability(), null);
  }
  assert.equal(state.accept(key, { ...pv, s: 64 }).changed, null);
  assert.equal(state.accept(key, { ...pv, v: false }).changed, null);
  assert.deepEqual(state.accept(key, pv).changed, { button: 3, press: 'short' });
  assert.equal(state.accept('unknown', pv), null);
});

test('WRC6 distinguishes broker outage, uninitialized health, unreachable and device faults and never replays presses', () => {
  const fault = { ...points[0], id: 'ERROR_CODE', topic: topic('ERROR_CODE'), type: 'INTEGER' };
  const state = initialized([...points, fault]);
  assert.equal(state.availability(), null);
  const press = () => state.accept(topic('PRESS_LONG', '6'), { v: true, ts: 2000, s: 0 }).changed;
  assert.deepEqual(press(), { button: 6, press: 'long' });
  state.accept(fault.topic, { v: 0, ts: 2000, s: 0 });
  assert.deepEqual(press(), { button: 6, press: 'long' });
  state.accept(topic('UNREACH'), { v: true, ts: 2000, s: 0 });
  assert.equal(state.availability(), 'device.unreachable');
  assert.equal(press(), null);
  state.accept(fault.topic, { v: 7, ts: 2000, s: 0 });
  state.accept(topic('UNREACH'), { v: false, ts: 2001, s: 0 });
  assert.equal(state.availability(), 'device.fault');
  assert.equal(press(), null);
  state.disconnect();
  assert.equal(state.availability(), 'device.bridge_offline');
  assert.equal(press(), null);
  state.connect();
  assert.equal(state.availability(), 'device.fault');
  assert.equal(state.faultCode(), 7);
  state.accept(topic('UNREACH'), { v: false, ts: 1000, s: 0 }, { retained: true });
  state.accept(fault.topic, { v: 0, ts: 1000, s: 0 }, { snapshot: true });
  assert.equal(state.accept(topic('PRESS_LONG', '6'), { v: true, ts: 1000, s: 0 }, { retained: true }).changed, null);
  assert.deepEqual(press(), { button: 6, press: 'long' });
});

test('WRC6 validates telemetry, gates voltage by matching status and clears stale values on reconnect', () => {
  const state = initialized();
  for (const [id, invalid] of [
    ['LOW_BAT', 'false'], ['UNREACH', 0], ['OPERATING_VOLTAGE', 5.1],
    ['OPERATING_VOLTAGE', -1], ['OPERATING_VOLTAGE', Infinity], ['OPERATING_VOLTAGE_STATUS', 3],
  ]) {
    state.accept(topic(id), { v: invalid, ts: 2000, s: 0 });
    assert.equal(state.value(id), null);
    state.accept(topic(id), { ...values[topic(id)], ts: 2000 });
  }
  state.accept(topic('OPERATING_VOLTAGE_STATUS'), { v: 2, ts: 2000, s: 0 });
  assert.equal(state.capabilities().measure_voltage, null);
  assert.equal(state.capabilities().measure_battery, null);
  state.accept(topic('LOW_BAT'), { v: true, ts: 2000, s: 0 });
  assert.equal(state.capabilities().measure_battery, 10);
  state.accept(topic('OPERATING_VOLTAGE_STATUS'), { v: 0, ts: 2001, s: 0 });
  state.accept(topic('OPERATING_VOLTAGE'), { v: 2.1, ts: 2001, s: 0 });
  assert.equal(state.capabilities().measure_battery, 0);
  state.disconnect();
  state.connect();
  assert.equal(Object.values(state.capabilities()).every(value => value === null), true);
  assert.equal(state.diagnostics().every(point => !point.current), true);
});
