'use strict';

const Homey = require('homey');
const pair = require('../../lib/ccu-jack/pair');
const { ILLUMINATION } = require('../../lib/slo-state');

module.exports = class SloDriver extends Homey.Driver {
  async onInit() {
    this.changed = new Map(Object.values(ILLUMINATION).map(metric => [
      metric, this.homey.flow.getDeviceTriggerCard(`HmIP-SLO-${metric}-changed`),
    ]));
  }

  async onPair(session) {
    return pair.call(this, session, 'HmIP-SLO', Object.keys(ILLUMINATION));
  }

  async triggerIlluminationChange(device, { metric, value }) {
    try { await this.changed.get(metric).trigger(device, { luminance: value }); }
    catch { this.error('Illuminance Flow failed'); }
  }
};
