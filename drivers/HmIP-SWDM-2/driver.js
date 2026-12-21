'use strict';

const Homey = require('homey');
const pair = require('../../lib/ccu-jack/pair');

module.exports = class SwdmDriver extends Homey.Driver {
  async onInit() {
    this.changed = this.homey.flow.getDeviceTriggerCard('HmIP-SWDM-2-changed');
  }

  async onPair(session) {
    return pair.call(this, session, 'HmIP-SWDM-2', ['STATE']);
  }

  async triggerStateChange(device, state) {
    try { await this.changed.trigger(device, { state }); }
    catch { this.error('Contact state Flow failed'); }
  }
};
