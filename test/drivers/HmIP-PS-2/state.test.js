'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PsState } = require('../../../drivers/HmIP-PS-2/state');
const { points, values, topic } = require('../../fixtures/ps');

function initialized(metadata = points) {
  const state = new PsState(metadata);
  state.connect();
  for (const point of metadata) {
    state.accept(point.topic, values[point.topic], { retained: true });
  }
  return state;
}

test('PS-2 selects relay feedback separately from the first writable virtual channel and exposes diagnostics', () => {
  const state = initialized([...points].reverse());
  assert.equal(state.availability(), null);
  assert.equal(state.commandPoint.channel, '3');
  assert.deepEqual(state.capabilities(), {
    onoff: false, measure_signal_strength: -63, measure_temperature: 27.5, alarm_heat: false,
  });
  assert.equal(state.diagnostics().length, points.length);
  for (const channel of ['3', '4', '5']) {
    assert.deepEqual(state.accept(topic('STATE', channel), { v: true, ts: 2000, s: 0 }), { changed: null });
    assert.equal(state.capabilities().onoff, false);
  }
  for (const v of [true, false, true]) {
    assert.deepEqual(state.accept(topic('STATE', '2'), { v, ts: 2000, s: 0 }), { changed: null });
    assert.equal(state.capabilities().onoff, v);
  }
  assert.equal(state.accept(topic('STATE', '2'), { v: false, ts: 1999, s: 0 }), null);
  assert.equal(state.accept(topic('STATE', '2'), { v: false, ts: 2000, s: 0 }, { duplicate: true }), null);
  assert.equal(state.accept(topic('STATE', '2'), values[topic('STATE', '2')], { snapshot: true }), null);
  assert.equal(state.capabilities().onoff, true);
});

test('PS-2 requires typed feedback and write permissions and derives channel numbers from metadata', () => {
  for (const metadata of [points.filter(point => point.channel !== '2'),
    points.filter(point => point.operations !== 7),
    points.map(point => ({ ...point, operations: undefined })),
    points.map(point => point.id === 'STATE' ? { ...point, type: 'INTEGER' } : point),
    points.map(point => point.id === 'STATE' ? { ...point, operations: -1 } : point)]) {
    assert.equal(PsState.supports(metadata), false);
    assert.throws(() => new PsState(metadata), /errors.no_switch/);
  }
  const metadata = points.map(point => {
    const channel = String(Number(point.channel) + 10);
    return { ...point, channel, path: point.path.replace(`/${point.channel}/`, `/${channel}/`),
      topic: point.topic.replace(`/${point.channel}/`, `/${channel}/`) };
  });
  const state = new PsState(metadata);
  assert.equal(state.commandPoint.channel, '13');
  assert.equal(state.mapping.get('STATE'), topic('STATE', '2').replace('/2/', '/12/'));
});

test('PS-2 clears malformed and bad-quality state and distinguishes reachability and overheating', () => {
  const state = initialized();
  let ts = 2000;
  for (const v of [0, 1, 'true', 'false', null, {}, NaN]) {
    state.accept(topic('STATE', '2'), { v, ts: ++ts, s: 0 });
    assert.equal(state.capabilities().onoff, null);
    assert.equal(state.availability(), 'device.state_missing');
  }
  for (const pv of [null, {}, { v: true, ts: -1, s: 0 }, { v: true, ts: ++ts, s: 64 }]) {
    state.accept(topic('STATE', '2'), pv);
    assert.equal(state.capabilities().onoff, null);
  }
  state.accept(topic('STATE', '2'), { v: false, ts: ++ts, s: 0 });
  assert.equal(state.availability(), null);
  state.accept(topic('ERROR_OVERHEAT'), { v: true, ts: ++ts, s: 0 });
  assert.equal(state.capabilities().alarm_heat, true);
  assert.equal(state.availability(), 'device.overheat');
  state.accept(topic('UNREACH'), { v: true, ts: ++ts, s: 0 });
  assert.equal(state.availability(), 'device.unreachable');
  state.accept(topic('UNREACH'), { v: false, ts: ++ts, s: 0 });
  state.accept(topic('ERROR_OVERHEAT'), { v: false, ts: ++ts, s: 0 });
  state.accept(topic('ERROR_CODE'), { v: 4, ts: ++ts, s: 0 });
  assert.equal(state.availability(), 'device.fault');
  state.accept(topic('ERROR_CODE'), { v: 0, ts: ++ts, s: 0 });
  state.accept(topic('ERROR_OVERHEAT'), { v: 'false', ts: ts + 1, s: 0 });
  assert.equal(state.capabilities().alarm_heat, null);
  assert.equal(state.availability(), 'device.state_missing');
  state.disconnect();
  assert.equal(state.availability(), 'device.bridge_offline');
  state.connect();
  assert.equal(state.availability(), 'device.state_missing');
});

test('PS-2 optional readings stay unknown and invalid temperature or RSSI does not invalidate relay feedback', () => {
  const state = initialized();
  for (const v of ['27', null, Infinity, -274]) {
    state.accept(topic('ACTUAL_TEMPERATURE'), { v, ts: 2000, s: 0 });
    assert.equal(state.capabilities().measure_temperature, null);
    assert.equal(state.availability(), null);
  }
  state.accept(topic('ACTUAL_TEMPERATURE'), { v: 0, ts: 2001, s: 0 });
  assert.equal(state.capabilities().measure_temperature, 0);
  state.accept(topic('RSSI_DEVICE'), { v: 0, ts: 2000, s: 0 });
  assert.equal(state.capabilities().measure_signal_strength, null);
  const minimal = initialized(points.filter(point => point.id === 'STATE'));
  assert.equal(minimal.availability(), null);
  assert.equal(minimal.capabilities().alarm_heat, null);
  assert.equal(minimal.capabilities().measure_temperature, null);
});

test('PS-2 missing optional diagnostics do not block valid relay state and reachability on startup or reconnect', () => {
  for (const reconnect of [false, true]) {
    const state = reconnect ? initialized() : new PsState(points);
    if (reconnect) state.disconnect();
    state.connect();
    assert.equal(state.availability(), 'device.state_missing');
    state.accept(topic('STATE', '2'), { v: true, ts: 2000, s: 0 }, { retained: true });
    assert.equal(state.availability(), 'device.state_missing');
    state.accept(topic('UNREACH'), { v: false, ts: 2000, s: 0 }, { retained: true });
    assert.equal(state.availability(), null);
    assert.equal(state.capabilities().onoff, true);
    assert.equal(state.capabilities().alarm_heat, null);
    assert.equal(state.capabilities().measure_temperature, null);
    for (const id of ['ERROR_CODE', 'ERROR_OVERHEAT', 'ERROR_OVERLOAD', 'ACTUAL_TEMPERATURE']) {
      assert.equal(state.value(id), null);
      assert.equal(state.diagnostics().find(point => point.id === id).current, false);
      assert.equal(state.accept(topic(id), undefined, { snapshot: true }), null);
      assert.equal(state.availability(), null);
    }
  }
});

test('PS-2 startup diagnostic placeholders leave alarms and temperature unknown without blocking valid relay feedback', () => {
  for (const flags of [{ retained: true }, { snapshot: true }]) {
    for (const ts of [0, 1500]) {
      const state = new PsState(points);
      const uncertain = new Set(['ERROR_CODE', 'ERROR_OVERHEAT', 'ERROR_OVERLOAD', 'ACTUAL_TEMPERATURE']);
      state.connect();
      for (const point of points) {
        const pv = values[point.topic];
        state.accept(point.topic, uncertain.has(point.id) ? { ...pv, ts, s: 100 } : pv, flags);
      }
      assert.equal(state.availability(), null);
      assert.equal(state.capabilities().onoff, false);
      assert.equal(state.capabilities().alarm_heat, null);
      assert.equal(state.capabilities().measure_temperature, null);
      for (const point of state.diagnostics().filter(point => uncertain.has(point.id))) {
        assert.deepEqual(point.pv, { ...values[point.topic], ts, s: 100 });
        assert.equal(point.invalid, false);
      }
      state.accept(topic('UNREACH'), { v: false, ts: 2000, s: 100 });
      assert.equal(state.availability(), 'device.state_missing');
      state.accept(topic('UNREACH'), { v: false, ts: 2001, s: 0 });
      state.accept(topic('STATE', '2'), { v: true, ts: 2000, s: 100 });
      assert.equal(state.availability(), 'device.state_missing');
    }
  }
});

for (const [id, reason] of [['ERROR_OVERHEAT', 'device.overheat'], ['ERROR_OVERLOAD', 'device.overload']]) {
  test(`PS-2 ${id} rejects malformed and bad-quality reports and preserves confirmed alarms through reconnect`, () => {
    for (const pv of [null, {}, { v: 'false', ts: 2000, s: 0 }, { v: 'false', ts: 2000, s: 100 },
      { v: true, ts: 2000, s: 100 }, { v: false, ts: 2000, s: 200 }, { v: false, ts: -1, s: 100 }]) {
      const state = initialized();
      state.accept(topic(id), pv);
      assert.equal(state.availability(), 'device.state_missing', JSON.stringify(pv));
      state.accept(topic(id), { v: false, ts: 3000, s: 0 });
      assert.equal(state.availability(), null);
    }
    const state = initialized();
    state.accept(topic(id), { v: true, ts: 2000, s: 0 });
    assert.equal(state.availability(), reason);
    state.accept(topic(id), { v: false, ts: 2001, s: 100 });
    assert.equal(state.availability(), reason);
    if (id === 'ERROR_OVERHEAT') assert.equal(state.capabilities().alarm_heat, true);
    state.accept(topic(id), { v: 'false', ts: 2002, s: 0 });
    assert.equal(state.availability(), reason);
    state.disconnect();
    state.connect();
    for (const point of points.filter(point => point.id !== id)) {
      state.accept(point.topic, values[point.topic], { snapshot: true });
    }
    assert.equal(state.availability(), reason);
    state.accept(topic(id), { v: false, ts: 0, s: 100 }, { snapshot: true });
    assert.equal(state.availability(), reason);
    if (id === 'ERROR_OVERHEAT') assert.equal(state.capabilities().alarm_heat, true);
    state.accept(topic(id), { v: false, ts: 3000, s: 0 });
    assert.equal(state.availability(), null);
    assert.equal(state.capabilities().alarm_heat, false);
    assert.equal(state.accept(topic(id), { v: true, ts: 2000, s: 0 }, { snapshot: true }), null);
    assert.equal(state.availability(), null);
  });
}
