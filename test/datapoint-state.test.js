'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const models = [
  ['HmIP-SRH', 'SrhState', 'srh'], ['HmIP-SLO', 'SloState', 'slo'],
  ['HmIP-STHO-A', 'SthoState', 'stho'], ['HmIP-SWDM-2', 'SwdmState', 'swdm'],
  ['HmIP-PS-2', 'PsState', 'ps'], ['HmIP-SCI', 'SciState', 'sci'],
  ['HmIP-WRC6', 'Wrc6State', 'wrc6'],
];

for (const [model, className, name] of models) {
  test(`${model} starts with missing or uncertain zero ERROR_CODE at any timestamp while requiring valid reachability`, () => {
    const State = require(`../drivers/${model}/state`)[className];
    const fixture = require(`./fixtures/${name}`);
    const error = fixture.points.find(point => point.id === 'ERROR_CODE') || {
      id: 'ERROR_CODE', type: 'INTEGER', channel: '0',
      topic: `device/status/${fixture.serial}/0/ERROR_CODE`,
    };
    const points = fixture.points.includes(error) ? fixture.points : [...fixture.points, error];
    const state = new State(points);
    state.connect();
    for (const point of points.filter(point => !['ERROR_CODE', 'UNREACH'].includes(point.id))) {
      assert.equal(state.accept(point.topic, fixture.values[point.topic], { retained: true, snapshot: true }).changed, null);
    }
    assert.equal(state.availability(), 'device.state_missing');
    const reach = points.find(point => point.id === 'UNREACH');
    state.accept(reach.topic, { v: false, ts: 0, s: 100 }, { snapshot: true });
    assert.equal(state.availability(), 'device.state_missing');
    state.accept(reach.topic, { v: false, ts: 1000, s: 0 });
    assert.equal(state.availability(), null);
    assert.equal(state.value('ERROR_CODE'), null);
    for (const ts of [0, 1500, 1797930000000]) {
      const pv = { v: 0, ts, s: 100 };
      state.accept(error.topic, pv, { snapshot: true });
      assert.equal(state.availability(), null);
      assert.equal(state.value('ERROR_CODE'), null);
      assert.equal(state.faultCode(), null);
      assert.deepEqual(state.diagnostics().find(point => point.id === 'ERROR_CODE').pv, pv);
    }
    state.accept(reach.topic, { v: true, ts: 2000, s: 0 });
    assert.equal(state.availability(), 'device.unreachable');
    state.disconnect();
    assert.equal(state.availability(), 'device.bridge_offline');
  });
}

const { PsState } = require('../drivers/HmIP-PS-2/state');
const ps = require('./fixtures/ps');

function initialized() {
  const state = new PsState(ps.points);
  state.connect();
  for (const point of ps.points.filter(point => point.id !== 'ERROR_CODE')) {
    state.accept(point.topic, ps.values[point.topic], { snapshot: true });
  }
  return state;
}

test('PS-2 only exempts uncertain zero fault data; malformed, nonzero and bad-quality reports still block', () => {
  for (const pv of [null, {}, { v: '0', ts: 0, s: 100 }, { v: 7, ts: 0, s: 100 },
    { v: 0, ts: 0, s: 200 }, { v: 0, ts: 2000, s: 64 }, { v: -1, ts: 2000, s: 0 },
    { v: '0', ts: 2000, s: 0 }, { v: 0, ts: -1, s: 100 }]) {
    const state = initialized();
    state.accept(ps.topic('ERROR_CODE'), pv);
    assert.equal(state.availability(), 'device.state_missing', JSON.stringify(pv));
    state.accept(ps.topic('ERROR_CODE'), { v: 0, ts: 3000, s: 0 });
    assert.equal(state.availability(), null);
  }
  const state = initialized();
  state.accept(ps.topic('STATE', '2'), { v: false, ts: 2000, s: 100 });
  assert.equal(state.availability(), 'device.state_missing');
  state.accept(ps.topic('STATE', '2'), { v: true, ts: 3000, s: 0 });
  assert.equal(state.availability(), null);
  state.accept(ps.topic('ERROR_OVERHEAT'), { v: false, ts: 2000, s: 100 });
  assert.equal(state.availability(), null);
  assert.equal(state.capabilities().alarm_heat, null);
});

test('PS-2 preserves a confirmed fault across reconnect and unknown snapshots until a valid clear report', () => {
  const state = initialized();
  const errorTopic = ps.topic('ERROR_CODE');
  state.accept(errorTopic, { v: 7, ts: 2000, s: 0 });
  assert.equal(state.availability(), 'device.fault');
  state.disconnect();
  state.connect();
  for (const point of ps.points.filter(point => point.id !== 'ERROR_CODE')) {
    state.accept(point.topic, ps.values[point.topic], { snapshot: true });
  }
  assert.equal(state.availability(), 'device.fault');
  assert.equal(state.faultCode(), 7);
  state.accept(errorTopic, { v: 0, ts: 2500, s: 100 });
  assert.equal(state.value('ERROR_CODE'), null);
  assert.equal(state.availability(), 'device.fault');
  assert.equal(state.faultCode(), 7);
  state.accept(errorTopic, { v: 0, ts: 0, s: 100 }, { snapshot: true });
  assert.equal(state.value('ERROR_CODE'), null);
  assert.equal(state.availability(), 'device.fault');
  assert.equal(state.faultCode(), 7);
  state.accept(errorTopic, { v: '0', ts: 3000, s: 0 });
  assert.equal(state.availability(), 'device.state_missing');
  state.accept(errorTopic, { v: 0, ts: 0, s: 100 }, { snapshot: true });
  assert.equal(state.availability(), 'device.state_missing');
  state.accept(errorTopic, { v: 0, ts: 4000, s: 0 });
  assert.equal(state.availability(), null);
  assert.equal(state.faultCode(), 0);
  assert.equal(state.accept(errorTopic, { v: 7, ts: 2000, s: 0 }, { snapshot: true }), null);
  assert.equal(state.availability(), null);
});

test('SWDM-2 unknown ERROR_CODE permits live edges without inventing startup or reconnect transitions', () => {
  const { SwdmState } = require('../drivers/HmIP-SWDM-2/state');
  const swdm = require('./fixtures/swdm');
  const state = new SwdmState(swdm.points);
  const initialize = () => {
    state.connect();
    state.accept(swdm.topic('ERROR_CODE'), { v: 0, ts: 0, s: 100 }, { snapshot: true });
    state.accept(swdm.topic('UNREACH'), { v: false, ts: 1000, s: 0 }, { retained: true });
    assert.equal(state.accept(swdm.topic('STATE'), { v: 0, ts: 1000, s: 0 }, { snapshot: true }).changed, null);
    assert.equal(state.availability(), null);
  };
  initialize();
  for (const v of [1, 0, 1]) {
    assert.equal(state.accept(swdm.topic('STATE'), { v, ts: 2000, s: 0 }).changed, Boolean(v));
  }
  state.disconnect();
  initialize();
  assert.equal(state.accept(swdm.topic('STATE'), { v: 1, ts: 2000, s: 0 }).changed, true);
});
