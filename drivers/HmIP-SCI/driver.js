'use strict';

const Homey = require('homey');
const pair = require('../../lib/ccu-jack/pair');
const { SciState } = require('./state');

module.exports = class SciDriver extends Homey.Driver {
  async onInit() {
    this.changed = this.homey.flow.getDeviceTriggerCard('HmIP-SCI-changed');
  }

  async onPair(session) {
    return pair.call(this, session, 'HmIP-SCI', ['STATE'], SciState.supports);
  }

  async triggerStateChange(device, state) {
    try { await this.changed.trigger(device, { state }); }
    catch { this.error('Contact state Flow failed'); }
  }
};
