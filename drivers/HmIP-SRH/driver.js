'use strict';

const Homey = require('homey');
const pair = require('../../lib/ccu-jack/pair');

module.exports = class SrhDriver extends Homey.Driver {
  async onInit() {
    this.changed = this.homey.flow.getDeviceTriggerCard('HmIP-SRH-changed');
    this.changed.registerRunListener(async (args, state) => args.state === state.state);
    this.genericChanged = this.homey.flow.getTriggerCard('HmIP-SRH-changed-generic');
    this.homey.flow.getConditionCard('HmIP-SRH-state-is').registerRunListener(async ({ device, state }) => (
      device.getAvailable() && device.getCapabilityValue('homematic_rhs_state') === state
    ));
    this.homey.flow.getConditionCard('HmIP-SRH-all-same').registerRunListener(async ({ state }) => {
      const devices = this.getDevices();
      return devices.length > 0 && devices.every(device => device.getAvailable()
        && device.getCapabilityValue('homematic_rhs_state') === state);
    });
    this.homey.flow.getConditionCard('HmIP-SRH-any-have-state').registerRunListener(async ({ state }) => (
      this.getDevices().some(device => device.getAvailable()
        && device.getCapabilityValue('homematic_rhs_state') === state)
    ));
    this.homey.flow.getConditionCard('HmIP-SRH-any-is-unavailable').registerRunListener(async () => (
      this.getDevices().some(device => !device.getAvailable())
    ));
  }

  async onPair(session) {
    return pair.call(this, session, 'HmIP-SRH', ['STATE']);
  }

  async triggerStateChange(device, state) {
    const tokens = {
      state, device: device.getName(),
      state_label: this.homey.__(`states.${state}`),
      device_serial: device.getData().serial,
    };
    // Both triggers see the updated capability and availability. No timer needed.
    const results = await Promise.allSettled([
      this.changed.trigger(device, {}, { state }),
      this.genericChanged.trigger(tokens),
    ]);
    for (const result of results) {
      if (result.status === 'rejected') this.error('Handle state Flow failed');
    }
  }
};
