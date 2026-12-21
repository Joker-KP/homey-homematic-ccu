'use strict';

const Homey = require('homey');
const pair = require('../../lib/ccu-jack/pair');
const { Wrc6State, PRESSES } = require('./state');

module.exports = class Wrc6Driver extends Homey.Driver {
  async onInit() {
    this.presses = new Map();
    for (const press of Object.values(PRESSES)) {
      const card = this.homey.flow.getDeviceTriggerCard(`HmIP-WRC6-${press}`);
      card.registerRunListener(async (args, state) => args.button === String(state.button));
      this.presses.set(press, card);
    }
  }

  async onPair(session) {
    return pair.call(this, session, 'HmIP-WRC6', ['PRESS_SHORT', 'PRESS_LONG'], Wrc6State.supports);
  }

  async triggerButtonPress(device, { button, press }) {
    try { await this.presses.get(press).trigger(device, { button }, { button }); }
    catch { this.error('Button press Flow failed'); }
  }
};
