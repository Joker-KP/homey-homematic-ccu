'use strict';

const JackDevice = require('../../lib/ccu-jack/device');
const { SloState } = require('../../lib/slo-state');

const MODEL = {
  id: 'HmIP-SLO', State: SloState, noStateError: 'errors.no_illumination',
  capabilities: [
    'measure_luminance.current', 'measure_luminance.average', 'measure_luminance.lowest',
    'measure_luminance.highest', 'measure_battery', 'measure_signal_strength',
    'alarm_battery', 'measure_voltage',
  ],
};

module.exports = class SloDevice extends JackDevice {
  get model() { return MODEL; }

  async onStateChange(change) {
    await this.driver.triggerIlluminationChange(this, change);
  }
};
