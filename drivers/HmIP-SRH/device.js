'use strict';

const JackDevice = require('../../lib/ccu-jack/device');
const { SrhState } = require('../../lib/srh-state');

const MODEL = {
  id: 'HmIP-SRH', State: SrhState, noStateError: 'errors.no_state',
  capabilities: [
    'homematic_rhs_state', 'measure_battery', 'measure_signal_strength', 'alarm_tamper',
    'alarm_battery', 'measure_voltage',
  ],
};

module.exports = class SrhDevice extends JackDevice {
  get model() { return MODEL; }

  async onStateChange(state) {
    await this.driver.triggerStateChange(this, state);
  }
};
