'use strict';

const JackDevice = require('../../lib/ccu-jack/device');
const { SwdmState } = require('./state');

const MODEL = {
  id: 'HmIP-SWDM-2', State: SwdmState, noStateError: 'errors.no_contact',
  capabilities: [
    'measure_battery', 'alarm_contact', 'measure_signal_strength',
    'alarm_battery', 'measure_voltage',
  ],
};

module.exports = class SwdmDevice extends JackDevice {
  get model() { return MODEL; }

  async onInit() {
    if (this.hasCapability('alarm_tamper')) {
      await this.removeCapability('alarm_tamper');
    }
    await super.onInit();
  }

  async onStateChange(state) {
    await this.driver.triggerStateChange(this, state);
  }
};
