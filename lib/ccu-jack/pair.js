'use strict';

const VeapClient = require('./veap');

module.exports = async function pair(session, model, required, validate = () => true) {
  let connectionId;
  session.setHandler('connections', async () => this.homey.app.listConnections()
    .map(({ id, name }) => ({ id, name })));
  session.setHandler('discover_ccus', async () => {
    try { return await this.homey.app.discoverCcus(); }
    catch (error) {
      throw new Error(this.homey.__(error.message.startsWith('errors.') ? error.message : 'errors.request'), { cause: error });
    }
  });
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
      const inventory = await client.discover(model);
      const existing = new Set(this.getDevices().map(device => device.getData().id));
      const devices = [];
      for (const item of inventory) {
        const id = `${connectionId}:${item.serial}`;
        if (existing.has(id)) continue;
        const points = await client.datapoints(item.serial);
        if (!required.every(id => points.some(point => point.id === id)) || !validate(points)) continue;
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
};
