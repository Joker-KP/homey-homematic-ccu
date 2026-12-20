'use strict';

const Homey = require('homey');

module.exports = class HomeMaticDevice extends Homey.Device {
  async onInit() {
    // Do not display stale capability values as a working integration.
    await this.setUnavailable(this.homey.__('device.not_implemented'));
  }
};
