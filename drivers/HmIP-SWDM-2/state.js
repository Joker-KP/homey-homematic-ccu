'use strict';

const { DatapointState, rssi } = require('../../lib/datapoint-state');

class SwdmState extends DatapointState {
  constructor(points) {
    super(points);
    const contact = this.points.get(this.mapping.get('STATE'));
    if (!contact || !['BOOL', 'ENUM', 'INTEGER'].includes(contact.type)) {
      throw new Error('errors.no_contact');
    }
    const voltage = this.points.get(this.mapping.get('OPERATING_VOLTAGE'));
    const status = points.find(point => point.id === 'OPERATING_VOLTAGE_STATUS' && point.channel === voltage?.channel);
    this.mapping.delete('OPERATING_VOLTAGE_STATUS');
    if (status) this.mapping.set(status.id, status.topic);
  }

  validValue(point, value) {
    if (point.id === 'STATE') {
      return point.type === 'BOOL' ? typeof value === 'boolean' : [0, 1].includes(value);
    }
    if (['LOW_BAT', 'SABOTAGE', 'UNREACH'].includes(point.id)) return typeof value === 'boolean';
    if (point.id === 'ERROR_CODE') return Number.isSafeInteger(value) && value >= 0;
    if (point.id === 'OPERATING_VOLTAGE') {
      return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 5;
    }
    if (point.id === 'OPERATING_VOLTAGE_STATUS') return [0, 1, 2].includes(value);
    return true;
  }

  contact() {
    const value = this.value('STATE');
    if (value === null) return null;
    // CCU-Jack retains the metadata type: BOOL or a numeric CLOSED/OPEN enum.
    return typeof value === 'boolean' ? value : value === 1;
  }

  availability() {
    return this.health() || (this.contact() === null ? 'device.state_missing' : null);
  }

  capabilities() {
    const low = this.value('LOW_BAT');
    const voltage = this.mapping.has('OPERATING_VOLTAGE_STATUS') && this.value('OPERATING_VOLTAGE_STATUS') !== 0
      ? null : this.value('OPERATING_VOLTAGE');
    // Two AAA cells: reference estimate, 2.4–3.0 V maps to 20–100%.
    const estimate = voltage === null ? null
      : Math.max(0, Math.min(100, Math.round(20 + 80 * (voltage - 2.4) / 0.6)));
    return {
      alarm_contact: this.contact(),
      measure_battery: low === true ? Math.min(10, estimate ?? 10) : estimate,
      alarm_battery: low,
      alarm_tamper: this.value('SABOTAGE'),
      measure_voltage: voltage,
      measure_signal_strength: rssi(this.value('RSSI_DEVICE')),
    };
  }

  accept(topic, pv, flags = {}) {
    const before = this.contact();
    const availableBefore = this.availability() === null;
    const result = super.accept(topic, pv, flags);
    if (!result) return null;
    const after = this.contact();
    return {
      // Never use truthiness here: closing (false) is a transition too.
      changed: this.mapping.get('STATE') === topic && !flags.retained && !flags.snapshot
        && before !== null && after !== null && before !== after && availableBefore
        && this.availability() === null ? after : null,
    };
  }
}

module.exports = { SwdmState };
