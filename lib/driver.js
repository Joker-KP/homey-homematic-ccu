'use strict';

const Homey = require('homey');

module.exports = class HomeMaticDriver extends Homey.Driver {
  async onPairListDevices() {
    // Keep pairing blocked until CCU-Jack discovery returns real devices.
    throw new Error(this.homey.__('pairing.not_implemented'));
  }
};
