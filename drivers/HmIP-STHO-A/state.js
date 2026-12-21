'use strict';

const { DatapointState, rssi } = require('../../lib/datapoint-state');

const MEASUREMENTS = {
  ACTUAL_TEMPERATURE: 'measure_temperature',
  HUMIDITY: 'measure_humidity',
};

class SthoState extends DatapointState {
  constructor(points) {
    super(points);
    if (!Object.keys(MEASUREMENTS).every(id => this.mapping.has(id))) {
      throw new Error('errors.no_climate');
    }
    // A status only describes the measurement on its own channel.
    for (const id of [...Object.keys(MEASUREMENTS), 'OPERATING_VOLTAGE']) {
      const measurement = this.points.get(this.mapping.get(id));
      const status = points.find(point => point.id === `${id}_STATUS` && point.channel === measurement?.channel);
      this.mapping.delete(`${id}_STATUS`);
      if (status) this.mapping.set(status.id, status.topic);
    }
  }

  validValue(point, value) {
    const ranges = { ACTUAL_TEMPERATURE: [-20, 55], HUMIDITY: [0, 99], OPERATING_VOLTAGE: [0, 5] };
    if (Object.hasOwn(ranges, point.id)) {
      const [min, max] = ranges[point.id];
      return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
    }
    if (['ACTUAL_TEMPERATURE_STATUS', 'HUMIDITY_STATUS', 'OPERATING_VOLTAGE_STATUS'].includes(point.id)) {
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
    return this.health() || (Object.keys(MEASUREMENTS).every(id => this.measurement(id) !== null)
      ? null : 'device.state_missing');
  }

  capabilities() {
    const result = Object.fromEntries(Object.entries(MEASUREMENTS)
      .map(([id, capability]) => [capability, this.measurement(id)]));
    const low = this.value('LOW_BAT');
    const voltage = this.measurement('OPERATING_VOLTAGE');
    // Two AA cells: reference estimate, 2.4–3.0 V maps to 20–100%.
    const estimate = voltage === null ? null
      : Math.max(0, Math.min(100, Math.round(20 + 80 * (voltage - 2.4) / 0.6)));
    result.measure_battery = low === true ? Math.min(10, estimate ?? 10) : estimate;
    result.alarm_battery = low;
    result.measure_voltage = voltage;
    result.measure_signal_strength = rssi(this.value('RSSI_DEVICE'));
    return result;
  }
}

module.exports = { SthoState, MEASUREMENTS };
