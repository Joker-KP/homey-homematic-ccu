'use strict';

const Homey = require('homey');

module.exports = class HomeMaticApp extends Homey.App {
  async onInit() {
    this.log('HomeMatic initialized. CCU-Jack integration is not implemented yet.');
  }
};
