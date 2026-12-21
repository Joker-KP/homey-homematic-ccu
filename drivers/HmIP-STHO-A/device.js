'use strict';

const JackDevice = require('../../lib/ccu-jack/device');
const { SthoState } = require('../../lib/stho-state');

const MODEL = {
  id: 'HmIP-STHO-A', State: SthoState, noStateError: 'errors.no_climate',
  capabilities: [
    'measure_battery', 'measure_humidity', 'measure_temperature', 'measure_signal_strength',
    'alarm_battery', 'measure_voltage',
  ],
};

module.exports = class SthoDevice extends JackDevice {
  get model() { return MODEL; }
};
