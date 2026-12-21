'use strict';

const JackDevice = require('../../lib/ccu-jack/device');
const { SwdmState } = require('../../lib/swdm-state');

const MODEL = {
  id: 'HmIP-SWDM-2', State: SwdmState, noStateError: 'errors.no_contact',
  capabilities: [
    'measure_battery', 'alarm_contact', 'measure_signal_strength',
    'alarm_battery', 'measure_voltage', 'alarm_tamper',
  ],
};

module.exports = class SwdmDevice extends JackDevice {
  get model() { return MODEL; }

  async onStateChange(state) {
    await this.driver.triggerStateChange(this, state);
  }
};
