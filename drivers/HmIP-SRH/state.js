'use strict';

const { DatapointState, validPV, rssi } = require('../../lib/datapoint-state');

class SrhState extends DatapointState {
  constructor(points) {
    super(points);
    if (!this.mapping.has('STATE')) throw new Error('errors.no_state');
  }

  validValue(point, value) {
    return point.id !== 'STATE' || [0, 1, 2].includes(value);
  }

  availability() {
    return this.health() || ([0, 1, 2].includes(this.value('STATE')) ? null : 'device.state_missing');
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
    const signal = rssi(this.value('RSSI_DEVICE'));
    if (signal !== null) result.measure_signal_strength = signal;
    return result;
  }

  accept(topic, pv, flags = {}) {
    const before = this.value('STATE');
    const availableBefore = this.availability() === null;
    const result = super.accept(topic, pv, flags);
    if (!result) return null;
    const after = this.value('STATE');
    return {
      changed: this.mapping.get('STATE') === topic && !flags.retained && !flags.snapshot
        && before !== null && before !== after && availableBefore && this.availability() === null
        ? String(after) : null,
    };
  }
}

module.exports = { SrhState, validPV, rssi };
