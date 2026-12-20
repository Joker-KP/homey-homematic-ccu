'use strict';

const Homey = require('homey');
const VeapClient = require('../../lib/ccu-jack/veap');

module.exports = class SrhDriver extends Homey.Driver {
  async onInit() {
    this.changed = this.homey.flow.getDeviceTriggerCard('HmIP-SRH-changed');
    this.changed.registerRunListener(async (args, state) => args.state === state.state);
    this.genericChanged = this.homey.flow.getTriggerCard('HmIP-SRH-changed-generic');
    this.homey.flow.getConditionCard('HmIP-SRH-state-is').registerRunListener(async ({ device, state }) => (
      device.getAvailable() && device.getCapabilityValue('homematic_rhs_state') === state
    ));
    this.homey.flow.getConditionCard('HmIP-SRH-all-same').registerRunListener(async ({ state }) => {
      const devices = this.getDevices();
      return devices.length > 0 && devices.every(device => device.getAvailable()
        && device.getCapabilityValue('homematic_rhs_state') === state);
    });
    this.homey.flow.getConditionCard('HmIP-SRH-any-have-state').registerRunListener(async ({ state }) => (
      this.getDevices().some(device => device.getAvailable()
        && device.getCapabilityValue('homematic_rhs_state') === state)
    ));
    this.homey.flow.getConditionCard('HmIP-SRH-any-is-unavailable').registerRunListener(async () => (
      this.getDevices().some(device => !device.getAvailable())
    ));
  }

  async onPair(session) {
    let connectionId;
    session.setHandler('connections', async () => this.homey.app.listConnections()
      .map(({ id, name }) => ({ id, name })));
    session.setHandler('save_connection', async config => {
      try { return await this.homey.app.saveConnection(config); }
      catch (error) {
        throw new Error(this.homey.__(error.message.startsWith('errors.') ? error.message : 'errors.request'), { cause: error });
      }
    });
    session.setHandler('select_connection', async id => {
      this.homey.app.getConfig(id);
      connectionId = id;
    });
    session.setHandler('list_devices', async () => {
      try {
        const client = new VeapClient(this.homey.app.getConfig(connectionId));
        const inventory = await client.discover();
        const existing = new Set(this.getDevices().map(device => device.getData().id));
        const devices = [];
        for (const item of inventory) {
          const id = `${connectionId}:${item.serial}`;
          if (existing.has(id)) continue;
          const points = await client.datapoints(item.serial);
          if (!points.some(point => point.id === 'STATE')) continue;
          devices.push({
            name: item.name,
            data: { id, connectionId, serial: item.serial },
            store: { points },
          });
        }
        return devices;
      } catch (error) {
        throw new Error(this.homey.__(error.message.startsWith('errors.') ? error.message : 'errors.request'), { cause: error });
      }
    });
  }

  async triggerStateChange(device, state) {
    const tokens = {
      state, device: device.getName(),
      state_label: this.homey.__(`states.${state}`),
      device_serial: device.getData().serial,
    };
    // Both triggers see the updated capability and availability. No timer needed.
    const results = await Promise.allSettled([
      this.changed.trigger(device, {}, { state }),
      this.genericChanged.trigger(tokens),
    ]);
    for (const result of results) {
      if (result.status === 'rejected') this.error('Handle state Flow failed');
    }
  }
};
