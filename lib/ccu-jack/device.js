'use strict';

const Homey = require('homey');

module.exports = class JackDevice extends Homey.Device {
  async onInit() {
    this.updates = Promise.resolve();
    this.generation = 0;
    this.lifecycle = Promise.resolve();
    this.disposed = false;
    if (this.hasCapability('measure_signal_strength.ccu')) {
      await this.removeCapability('measure_signal_strength.ccu');
    }
    for (const capability of this.model.capabilities) {
      if (!this.hasCapability(capability)) await this.addCapability(capability);
    }
    this.homey.app.devices.add(this);
    await this.restartConnection();
  }

  async onStateChange() {}

  restartConnection() {
    const restart = async () => {
      if (this.disposed || this.homey.app.stopping) return;
      this.stopConnection();
      const generation = this.generation;
      await this.updates;
      if (this.disposed || this.homey.app.stopping || generation !== this.generation) return;
      await this.setUnavailable(this.homey.__('device.connecting'));
      if (this.disposed || this.homey.app.stopping || generation !== this.generation) return;
      this.failure = null;
      try {
        const points = this.getStoreValue('points');
        if (!Array.isArray(points)) throw new Error(this.model.noStateError);
        this.state = new this.model.State(points);
        const connection = this.homey.app.getConnection(this.getData().connectionId);
        const enqueue = operation => {
          this.updates = this.updates.then(async () => {
            if (generation !== this.generation) return;
            await operation();
            if (generation === this.generation) this.homey.app.publishDevice(this);
          }).catch(async () => {
            this.error('Device state update failed');
            if (generation !== this.generation) return;
            this.failure = 'device.update_failed';
            await this.setUnavailable(this.homey.__(this.failure)).catch(() => {});
            this.homey.app.publishDevice(this);
          });
        };
        this.unwatch = connection.watch(this.getData().serial, points, {
          onStart: () => {
            const epoch = connection.epoch;
            enqueue(async () => {
              this.connectionEpoch = epoch;
              this.state.connect();
              await this.updateAvailability();
            });
          },
          onOffline: () => enqueue(async () => { this.state.disconnect(); await this.updateAvailability(); }),
          onData: (topic, pv, flags) => enqueue(async () => {
            const result = this.state.accept(topic, pv, flags);
            if (!result) return;
            for (const [capability, value] of Object.entries(this.state.capabilities())) {
              if (generation !== this.generation) return;
              if (this.getCapabilityValue(capability) !== value) await this.setCapabilityValue(capability, value);
            }
            if (generation !== this.generation) return;
            await this.updateAvailability();
            if (generation === this.generation && result.changed !== null) {
              await this.onStateChange(result.changed);
            }
          }),
        });
      } catch (error) {
        this.failure = error.message.startsWith('errors.') ? error.message : 'errors.request';
        await this.setUnavailable(this.homey.__(this.failure));
        this.homey.app.publishDevice(this);
      }
    };
    const result = this.lifecycle.then(restart);
    this.lifecycle = result.catch(() => {});
    return result;
  }

  async updateAvailability() {
    this.failure = null;
    const reason = this.state.availability();
    if (reason) await this.setUnavailable(this.homey.__(reason, { code: this.state.faultCode() }));
    else if (!this.getAvailable()) await this.setAvailable();
  }

  stopConnection() {
    ++this.generation;
    this.unwatch?.();
    this.unwatch = null;
    this.state?.disconnect();
  }

  describe() {
    return {
      id: this.getData().id, name: this.getName(), serial: this.getData().serial,
      model: this.model.id, connectionId: this.getData().connectionId, available: this.getAvailable(),
      revision: this.revision || 0,
      reason: this.failure || this.state?.availability() || null,
      errorCode: this.state?.faultCode() ?? null,
      faultStatusUnknown: Boolean(this.state?.mapping.has('ERROR_CODE') && this.state.value('ERROR_CODE') === null),
      capabilities: this.state?.capabilities() || {},
      datapoints: this.state?.diagnostics() || [],
    };
  }

  async onRenamed() {
    this.homey.app.publishDevice(this);
  }

  async onDeleted() {
    this.disposed = true;
    this.stopConnection();
    this.homey.app.devices.delete(this);
    await this.updates;
    await this.homey.api.realtime('srh_removed', this.getData().id);
  }

  async onUninit() {
    this.disposed = true;
    this.stopConnection();
    this.homey.app.devices.delete(this);
    await this.updates;
  }
};
