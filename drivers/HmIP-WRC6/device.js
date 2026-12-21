'use strict';

const JackDevice = require('../../lib/ccu-jack/device');
const { Wrc6State } = require('./state');

const MODEL = {
  id: 'HmIP-WRC6', State: Wrc6State, noStateError: 'errors.no_buttons',
  capabilities: ['measure_battery', 'alarm_battery', 'measure_voltage', 'measure_signal_strength'],
};

module.exports = class Wrc6Device extends JackDevice {
  get model() { return MODEL; }

  async onStateChange(event) {
    await this.driver.triggerButtonPress(this, event);
  }
};
