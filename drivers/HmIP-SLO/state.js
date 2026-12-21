'use strict';

const { DatapointState, rssi } = require('../../lib/datapoint-state');

const ILLUMINATION = {
  CURRENT_ILLUMINATION: 'current',
  AVERAGE_ILLUMINATION: 'average',
  LOWEST_ILLUMINATION: 'lowest',
  HIGHEST_ILLUMINATION: 'highest',
};

class SloState extends DatapointState {
  constructor(points) {
    super(points);
    if (!Object.keys(ILLUMINATION).every(id => this.mapping.has(id))) {
      throw new Error('errors.no_illumination');
    }
    // A measurement's status belongs to the same channel as that measurement.
    for (const id of [...Object.keys(ILLUMINATION), 'OPERATING_VOLTAGE']) {
      const measurement = this.points.get(this.mapping.get(id));
      const status = points.find(point => point.id === `${id}_STATUS` && point.channel === measurement?.channel);
      this.mapping.delete(`${id}_STATUS`);
      if (status) this.mapping.set(status.id, status.topic);
    }
  }

  validValue(point, value) {
    if (Object.hasOwn(ILLUMINATION, point.id) || point.id === 'OPERATING_VOLTAGE') {
      return typeof value === 'number' && Number.isFinite(value) && value >= 0
        && (point.id !== 'OPERATING_VOLTAGE' || value <= 5);
    }
    if (point.id.endsWith('_ILLUMINATION_STATUS') || point.id === 'OPERATING_VOLTAGE_STATUS') {
      return [0, 1, 2].includes(value);
    }
    if (['LOW_BAT', 'UNREACH'].includes(point.id)) return typeof value === 'boolean';
    if (point.id === 'ERROR_CODE') return Number.isSafeInteger(value) && value >= 0;
    return true;
  }

  measurement(id) {
    if (this.mapping.has(`${id}_STATUS`) && this.value(`${id}_STATUS`) !== 0) return null;
    return this.value(id);
  }

  availability() {
    // Some firmware does not initialize CURRENT_ILLUMINATION while statistics work.
    return this.health() || (Object.keys(ILLUMINATION).some(id => this.measurement(id) !== null)
      ? null : 'device.state_missing');
  }

  capabilities() {
    const result = {};
    for (const [id, metric] of Object.entries(ILLUMINATION)) {
      result[`measure_luminance.${metric}`] = this.measurement(id);
    }
    const low = this.value('LOW_BAT');
    result.alarm_battery = low;
    const voltage = this.measurement('OPERATING_VOLTAGE');
    result.measure_voltage = voltage;
    // Two AA cells: reference estimate, 2.4–3.0 V maps to 20–100%.
    const estimate = voltage === null ? null
      : Math.max(0, Math.min(100, Math.round(20 + 80 * (voltage - 2.4) / 0.6)));
    result.measure_battery = low === true ? Math.min(10, estimate ?? 10) : estimate;
    result.measure_signal_strength = rssi(this.value('RSSI_DEVICE'));
    return result;
  }

  accept(topic, pv, flags = {}) {
    const point = this.points.get(topic);
    if (!point) return null;
    const before = this.measurement(point.id);
    const availableBefore = this.availability() === null;
    const result = super.accept(topic, pv, flags);
    if (!result) return null;
    const after = this.measurement(point.id);
    const metric = Object.hasOwn(ILLUMINATION, point.id) ? ILLUMINATION[point.id] : null;
    return {
      changed: metric && this.mapping.get(point.id) === topic && !flags.retained && !flags.snapshot
        && before !== null && after !== null && before !== after && availableBefore
        && this.availability() === null ? { metric, value: after } : null,
    };
  }
}

module.exports = { SloState, ILLUMINATION };
