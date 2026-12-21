'use strict';

const { DatapointState, rssi } = require('../../lib/datapoint-state');

const PRESSES = {
  PRESS_SHORT: 'short',
  PRESS_LONG: 'long',
  PRESS_LONG_START: 'long-start',
  PRESS_LONG_RELEASE: 'long-release',
};

class Wrc6State extends DatapointState {
  constructor(points) {
    super(points);
    this.buttons = new Map();
    for (const point of points) {
      if (Object.hasOwn(PRESSES, point.id) && /^[1-6]$/.test(point.channel)
        && ['ACTION', 'BOOL'].includes(point.type)
        && (point.operations === undefined || (point.operations & 4) !== 0)) {
        this.buttons.set(point.topic, { button: Number(point.channel), press: PRESSES[point.id] });
      }
    }
    for (let button = 1; button <= 6; button++) {
      if (!['short', 'long'].every(press => [...this.buttons.values()]
        .some(event => event.button === button && event.press === press))) {
        throw new Error('errors.no_buttons');
      }
    }
    const voltage = this.points.get(this.mapping.get('OPERATING_VOLTAGE'));
    const status = points.find(point => point.id === 'OPERATING_VOLTAGE_STATUS' && point.channel === voltage?.channel);
    this.mapping.delete('OPERATING_VOLTAGE_STATUS');
    if (status) this.mapping.set(status.id, status.topic);
  }

  static supports(points) {
    try { new Wrc6State(points); return true; }
    catch { return false; }
  }

  validValue(point, value) {
    if (Object.hasOwn(PRESSES, point.id) || ['LOW_BAT', 'UNREACH'].includes(point.id)) {
      return typeof value === 'boolean';
    }
    if (point.id === 'ERROR_CODE') return Number.isSafeInteger(value) && value >= 0;
    if (point.id === 'OPERATING_VOLTAGE') {
      return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 5;
    }
    if (point.id === 'OPERATING_VOLTAGE_STATUS') return [0, 1, 2].includes(value);
    return true;
  }

  availability() {
    // Buttons are events, so availability must not wait for a press or a baseline.
    return this.health();
  }

  capabilities() {
    const low = this.value('LOW_BAT');
    const voltage = this.mapping.has('OPERATING_VOLTAGE_STATUS') && this.value('OPERATING_VOLTAGE_STATUS') !== 0
      ? null : this.value('OPERATING_VOLTAGE');
    // Two AAA cells: 2.4–3.0 V maps to 20–100%.
    const estimate = voltage === null ? null
      : Math.max(0, Math.min(100, Math.round(20 + 80 * (voltage - 2.4) / 0.6)));
    return {
      measure_battery: low === true ? Math.min(10, estimate ?? 10) : estimate,
      alarm_battery: low,
      measure_voltage: voltage,
      measure_signal_strength: rssi(this.value('RSSI_DEVICE')),
    };
  }

  accept(topic, pv, flags = {}) {
    const result = super.accept(topic, pv, flags);
    if (!result) return null;
    const event = this.buttons.get(topic);
    return {
      // Repeated true actions, even with identical timestamps, are separate events.
      // Transport-level proven MQTT replays are filtered by JackConnection.
      changed: event && !flags.retained && !flags.snapshot && !flags.duplicate
        && this.connected && this.seen.has(topic) && !this.invalid.has(topic)
        && pv?.s === 0 && pv.v === true && this.availability() === null ? event : null,
    };
  }
}

module.exports = { Wrc6State, PRESSES };
