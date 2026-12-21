'use strict';

const JackDevice = require('../../lib/ccu-jack/device');
const { SciState } = require('./state');

const MODEL = {
  id: 'HmIP-SCI', State: SciState, noStateError: 'errors.no_contact',
  capabilities: [
    'measure_battery', 'alarm_contact', 'measure_signal_strength',
    'alarm_battery', 'measure_voltage', 'alarm_tamper',
  ],
};

module.exports = class SciDevice extends JackDevice {
  get model() { return MODEL; }

  async onStateChange(state) {
    await this.driver.triggerStateChange(this, state);
  }
};
