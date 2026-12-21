'use strict';

const JackDevice = require('../../lib/ccu-jack/device');
const { PsState } = require('./state');

const MODEL = {
  id: 'HmIP-PS-2', State: PsState, noStateError: 'errors.no_switch',
  capabilities: ['onoff', 'measure_signal_strength', 'measure_temperature', 'alarm_heat'],
};

module.exports = class PsDevice extends JackDevice {
  get model() { return MODEL; }

  async onInit() {
    this.commands = Promise.resolve();
    this.commandEpoch = 0;
    this.commandTimeout = 10000;
    await super.onInit();
    this.registerCapabilityListener('onoff', value => this.setOnOff(value));
  }

  setOnOff(value) {
    const generation = this.generation;
    const epoch = this.commandEpoch;
    const transportEpoch = this.connectionEpoch;
    const execute = async () => {
      if (typeof value !== 'boolean') throw new Error('errors.switch_value');
      if (this.disposed || this.homey.app.stopping || generation !== this.generation || epoch !== this.commandEpoch
        || !this.getAvailable() || this.state?.availability() !== null) {
        throw new Error('errors.switch_unavailable');
      }
      const connection = this.homey.app.getConnection(this.getData().connectionId);
      if (connection.closed || !connection.connected || connection.epoch !== transportEpoch
        || this.connectionEpoch !== transportEpoch) throw new Error('errors.switch_unavailable');
      if (this.state.commandPoint.path.split('/')[2] !== this.getData().serial) throw new Error('errors.no_switch');
      let finish;
      const confirmation = new Promise((resolve, reject) => {
        const timer = setTimeout(() => finish(new Error('errors.switch_unconfirmed')), this.commandTimeout);
        finish = error => {
          clearTimeout(timer);
          if (this.pendingCommand?.finish !== finish) return;
          this.pendingCommand = null;
          if (error) reject(error); else resolve();
        };
        this.pendingCommand = { value, generation, finish };
      });
      try {
        const write = connection.veap.writeBoolean(this.state.commandPoint, value)
          .then(() => this.checkCommand()).catch(error => { finish(error); throw error; });
        // Keep the command queue locked until the HTTP operation has settled too.
        const outcomes = await Promise.allSettled([
          write,
          confirmation,
        ]);
        const failure = outcomes.find(outcome => outcome.status === 'rejected');
        if (failure) throw failure.reason;
        if (this.disposed || this.homey.app.stopping || generation !== this.generation || epoch !== this.commandEpoch
          || !this.getAvailable() || this.state?.availability() !== null
          || !connection.connected || connection.epoch !== transportEpoch
          || this.connectionEpoch !== transportEpoch) throw new Error('errors.switch_unavailable');
        if (this.state.value('STATE') !== value || this.getCapabilityValue('onoff') !== value) {
          throw new Error('errors.switch_unconfirmed');
        }
      } catch (error) {
        finish(error);
        throw error;
      }
    };
    const result = this.commands.then(execute);
    this.commands = result.catch(() => {});
    return result.catch(error => {
      throw new Error(this.homey.__(error.message.startsWith('errors.') ? error.message : 'errors.request'));
    });
  }

  checkCommand() {
    const pending = this.pendingCommand;
    if (!pending) return;
    if (this.disposed || this.homey.app.stopping || pending.generation !== this.generation
      || !this.getAvailable() || this.state?.availability() !== null) {
      pending.finish(new Error('errors.switch_unavailable'));
    } else if (this.state.value('STATE') === pending.value && this.getCapabilityValue('onoff') === pending.value) {
      pending.finish();
    }
  }

  async updateAvailability() {
    if (!this.state.connected) this.commandEpoch++;
    await super.updateAvailability();
    this.checkCommand();
  }

  stopConnection() {
    this.pendingCommand?.finish(new Error('errors.switch_unavailable'));
    super.stopConnection();
  }
};
