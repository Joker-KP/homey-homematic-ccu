'use strict';

function validPV(pv, point) {
  if (!pv || typeof pv !== 'object' || !Number.isSafeInteger(pv.ts) || pv.ts < 0
    || !Number.isInteger(pv.s) || pv.s < 0 || !Object.hasOwn(pv, 'v')) return false;
  if (pv.s !== 0) return true;
  if (['BOOL', 'ACTION'].includes(point.type)) return typeof pv.v === 'boolean';
  if (['INTEGER', 'ENUM'].includes(point.type)) return Number.isSafeInteger(pv.v);
  if (point.type === 'FLOAT') return typeof pv.v === 'number' && Number.isFinite(pv.v);
  if (point.type === 'STRING') return typeof pv.v === 'string';
  return ['boolean', 'string'].includes(typeof pv.v) || (typeof pv.v === 'number' && Number.isFinite(pv.v));
}

function rssi(value) {
  if (!Number.isInteger(value)) return null;
  if (value > 0 && value < 128) value = -value;
  else if (value > 128 && value < 256) value -= 256;
  else if (value < -128 && value > -256) value = -value - 256;
  return value >= -127 && value < 0 ? value : null;
}

class SrhState {
  constructor(points) {
    this.points = new Map(points.map(point => [point.topic, point]));
    this.values = new Map();
    this.seen = new Set();
    this.connected = false;
    this.invalid = new Set();
    this.mapping = new Map();
    // Choose from discovered metadata, never assume a channel number.
    for (const point of [...points].sort((a, b) => Number(a.channel) - Number(b.channel))) {
      if (!this.mapping.has(point.id)) this.mapping.set(point.id, point.topic);
    }
    if (!this.mapping.has('STATE')) throw new Error('errors.no_state');
  }

  connect() {
    this.connected = true;
    this.seen.clear();
    this.invalid.clear();
  }

  disconnect() {
    this.connected = false;
    this.seen.clear();
  }

  value(id) {
    const topic = this.mapping.get(id);
    const pv = this.values.get(topic);
    return this.seen.has(topic) && pv?.s === 0 && !this.invalid.has(topic) ? pv.v : null;
  }

  availability() {
    if (!this.connected) return 'device.bridge_offline';
    if (this.value('UNREACH') === true) return 'device.unreachable';
    const error = this.value('ERROR_CODE');
    if (typeof error === 'number' && error > 0) return 'device.fault';
    for (const id of ['STATE', 'UNREACH', 'ERROR_CODE']) {
      const topic = this.mapping.get(id);
      if (topic && (!this.seen.has(topic) || this.invalid.has(topic) || this.values.get(topic)?.s !== 0)) {
        return 'device.state_missing';
      }
    }
    return [0, 1, 2].includes(this.value('STATE')) ? null : 'device.state_missing';
  }

  capabilities() {
    const result = {};
    const state = this.value('STATE');
    if ([0, 1, 2].includes(state)) result.homematic_rhs_state = String(state);
    for (const [id, capability] of [['SABOTAGE', 'alarm_tamper'], ['LOW_BAT', 'alarm_battery']]) {
      const value = this.value(id);
      if (typeof value === 'boolean') result[capability] = value;
    }
    const voltage = this.value('OPERATING_VOLTAGE');
    const low = this.value('LOW_BAT');
    if (typeof voltage === 'number' && voltage >= 0 && voltage <= 5) {
      result.measure_voltage = voltage;
      // Reference HmIP-SRH estimate: 1.0–1.5 V maps to 20–100%.
      const estimate = Math.max(0, Math.min(100, Math.round(20 + 80 * (voltage - 1) / 0.5)));
      result.measure_battery = low === true ? Math.min(10, estimate) : estimate;
    } else if (low === true) result.measure_battery = 10;
    for (const [id, capability] of [['RSSI_DEVICE', 'measure_signal_strength'], ['RSSI_PEER', 'measure_signal_strength.ccu']]) {
      const value = rssi(this.value(id));
      if (value !== null) result[capability] = value;
    }
    return result;
  }

  accept(topic, pv, { retained = false, duplicate = false, snapshot = false } = {}) {
    const point = this.points.get(topic);
    if (!point) return null;
    // A REST read error has no process value; it must not invalidate a valid MQTT report.
    if (snapshot && pv === undefined) return null;
    const before = this.value('STATE');
    const availableBefore = this.availability() === null;
    if (!validPV(pv, point) || (point.id === 'STATE' && pv.s === 0 && ![0, 1, 2].includes(pv.v))) {
      this.invalid.add(topic);
      return { changed: null };
    }
    const previous = this.values.get(topic);
    if (this.seen.has(topic) && previous && (pv.ts < previous.ts
      || ((duplicate || snapshot) && pv.ts === previous.ts))) return null;
    this.invalid.delete(topic);
    this.values.set(topic, pv);
    this.seen.add(topic);
    const after = this.value('STATE');
    return {
      changed: point.id === 'STATE' && !retained && before !== null && before !== after
        && availableBefore && this.availability() === null ? String(after) : null,
    };
  }

  diagnostics() {
    return [...this.points.values()].map(point => ({
      ...point, pv: this.values.get(point.topic) || null,
      current: this.connected && this.seen.has(point.topic), invalid: this.invalid.has(point.topic),
    }));
  }
}

module.exports = { SrhState, validPV, rssi };
