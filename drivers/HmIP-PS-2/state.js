'use strict';

const { DatapointState, rssi } = require('../../lib/datapoint-state');

function switchPoints(points) {
  const states = points.filter(point => point.id === 'STATE' && point.type === 'BOOL'
    && Number.isInteger(point.operations) && point.operations >= 0 && point.operations <= 7
    && /^\/device\/[A-Za-z0-9_-]+\/\d+\/STATE$/.test(point.path))
    .sort((a, b) => Number(a.channel) - Number(b.channel));
  const feedback = states.find(point => (point.operations & 1) && !(point.operations & 2));
  const command = states.find(point => point.operations & 2);
  if (!feedback || !command || feedback.path.split('/')[2] !== command.path.split('/')[2]) return null;
  return { feedback, command };
}

class PsState extends DatapointState {
  static supports(points) { return switchPoints(points) !== null; }

  constructor(points) {
    super(points);
    const selected = switchPoints(points);
    if (!selected) throw new Error('errors.no_switch');
    this.mapping.set('STATE', selected.feedback.topic);
    this.commandPoint = selected.command;
  }

  validValue(point, value) {
    if (['STATE', 'UNREACH', 'ERROR_OVERHEAT', 'ERROR_OVERLOAD'].includes(point.id)) {
      return typeof value === 'boolean';
    }
    if (point.id === 'ERROR_CODE') return Number.isSafeInteger(value) && value >= 0;
    if (point.id === 'ACTUAL_TEMPERATURE') return typeof value === 'number' && Number.isFinite(value)
      && value >= -273.15;
    return true;
  }

  availability() {
    const health = this.health();
    if (health) return health;
    for (const [id, reason] of [['ERROR_OVERHEAT', 'device.overheat'], ['ERROR_OVERLOAD', 'device.overload']]) {
      if (this.value(id) === true) return reason;
      if (this.mapping.has(id) && this.value(id) === null) return 'device.state_missing';
    }
    return this.value('STATE') === null ? 'device.state_missing' : null;
  }

  capabilities() {
    return {
      onoff: this.value('STATE'),
      measure_signal_strength: rssi(this.value('RSSI_DEVICE')),
      measure_temperature: this.value('ACTUAL_TEMPERATURE'),
      alarm_heat: this.value('ERROR_OVERHEAT'),
    };
  }
}

module.exports = { PsState };
