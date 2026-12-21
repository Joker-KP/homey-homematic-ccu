'use strict';

const Homey = require('homey');
const pair = require('../../lib/ccu-jack/pair');
const { PsState } = require('./state');

module.exports = class PsDriver extends Homey.Driver {
  async onPair(session) {
    return pair.call(this, session, 'HmIP-PS-2', ['STATE'], PsState.supports);
  }
};
