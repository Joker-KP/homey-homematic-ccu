'use strict';

const { ContactState } = require('../../lib/contact-state');

class SciState extends ContactState {
  static supports(points) {
    try { new SciState(points); return true; }
    catch { return false; }
  }

  validValue(point, value) {
    if (point.id === 'SABOTAGE') return typeof value === 'boolean';
    return super.validValue(point, value);
  }

  capabilities() {
    return { ...super.capabilities(), alarm_tamper: this.value('SABOTAGE') };
  }
}

module.exports = { SciState };
