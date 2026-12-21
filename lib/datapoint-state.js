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

class DatapointState {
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

  validValue() {
    return true;
  }

  health() {
    if (!this.connected) return 'device.bridge_offline';
    if (this.value('UNREACH') === true) return 'device.unreachable';
    const error = this.value('ERROR_CODE');
    if (typeof error === 'number' && error > 0) return 'device.fault';
    for (const id of ['UNREACH', 'ERROR_CODE']) {
      if (this.mapping.has(id) && this.value(id) === null) return 'device.state_missing';
    }
    return null;
  }

  accept(topic, pv, { duplicate = false, snapshot = false } = {}) {
    const point = this.points.get(topic);
    if (!point) return null;
    // A REST read error has no process value; it must not invalidate a valid MQTT report.
    if (snapshot && pv === undefined) return null;
    const previous = this.values.get(topic);
    if (this.seen.has(topic) && previous && pv && Number.isSafeInteger(pv.ts) && pv.ts >= 0
      && (pv.ts < previous.ts || ((duplicate || snapshot) && pv.ts === previous.ts))) return null;
    if (!validPV(pv, point) || (pv.s === 0 && !this.validValue(point, pv.v))) {
      this.invalid.add(topic);
      return { changed: null };
    }
    this.invalid.delete(topic);
    this.values.set(topic, pv);
    this.seen.add(topic);
    return { changed: null };
  }

  diagnostics() {
    return [...this.points.values()].map(point => ({
      ...point, pv: this.values.get(point.topic) || null,
      current: this.connected && this.seen.has(point.topic), invalid: this.invalid.has(point.topic),
    }));
  }
}

module.exports = { DatapointState, validPV, rssi };
