'use strict';

const Homey = require('homey');
const pair = require('../../lib/ccu-jack/pair');
const { MEASUREMENTS } = require('../../lib/stho-state');

module.exports = class SthoDriver extends Homey.Driver {
  async onPair(session) {
    return pair.call(this, session, 'HmIP-STHO-A', Object.keys(MEASUREMENTS));
  }
};
