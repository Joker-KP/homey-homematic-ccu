'use strict';

const Homey = require('homey');
const { randomUUID } = require('node:crypto');
const { normalizeConfig, publicConfig, discoverySuggestion } = require('./lib/ccu-jack/config');
const { CcuDiscovery } = require('./lib/ccu-jack/discovery');
const VeapClient = require('./lib/ccu-jack/veap');
const JackConnection = require('./lib/ccu-jack/connection');

module.exports = class HomeMaticApp extends Homey.App {
  async onInit() {
    this.connections = new Map();
    this.devices = new Set();
    this.configQueue = Promise.resolve();
    this.stopping = false;
    this.revision = 0;
    this.discovery = new CcuDiscovery();
    this.log('HomeMatic CCU initialized');
  }

  configs() {
    return this.homey.settings.get('ccu_jack_connections') || [];
  }

  listConnections() {
    return this.configs().map(publicConfig);
  }

  getConfig(id) {
    const config = this.configs().find(item => item.id === id);
    if (!config) throw new Error('errors.connection_missing');
    return config;
  }

  async discoverCcus(connectionId) {
    if (this.stopping) throw new Error('errors.discovery');
    const previous = connectionId ? this.getConfig(connectionId) : null;
    const results = await this.discovery.scan();
    const candidates = previous?.ccuSerial
      ? results.filter(ccu => ccu.serial === previous.ccuSerial) : results;
    const serials = new Set(candidates.map(ccu => ccu.serial));
    if (serials.size !== candidates.length) throw new Error('errors.discovery_ambiguous');
    return candidates.map(ccu => discoverySuggestion(ccu, previous));
  }

  async saveConnection(input) {
    const save = async () => {
      const previous = input.id ? this.getConfig(input.id) : null;
      const config = normalizeConfig({
        ...input,
        ccuSerial: input.ccuSerial ?? previous?.ccuSerial,
        recoveryDelay: input.recoveryDelay === undefined ? previous?.recoveryDelay : input.recoveryDelay,
        password: input.clearPassword ? '' : (input.password || previous?.password || ''),
      });
      if (previous?.ccuSerial && config.ccuSerial !== previous.ccuSerial) {
        throw new Error('errors.ccu_mismatch');
      }
      // Check both transports before saving credentials or disrupting devices.
      const inventory = await new VeapClient(config).discover();
      await new JackConnection(config).probe();
      const id = previous?.id || randomUUID();
      const configs = this.configs().filter(item => item.id !== id);
      configs.push({ ...config, id });
      this.homey.settings.set('ccu_jack_connections', configs);
      const client = this.connections.get(id);
      this.connections.delete(id);
      if (client) client.close();
      await Promise.all([...this.devices].filter(device => device.getData().connectionId === id)
        .map(device => device.restartConnection()));
      return { id, found: inventory.length };
    };
    const result = this.configQueue.then(save);
    this.configQueue = result.catch(() => {});
    return result;
  }

  async deleteConnection(id) {
    const remove = async () => {
      this.getConfig(id);
      if ([...this.devices].some(device => device.getData().connectionId === id)) throw new Error('errors.in_use');
      this.homey.settings.set('ccu_jack_connections', this.configs().filter(item => item.id !== id));
      this.connections.get(id)?.close();
      this.connections.delete(id);
    };
    const result = this.configQueue.then(remove);
    this.configQueue = result.catch(() => {});
    return result;
  }

  getConnection(id) {
    if (this.stopping) throw new Error('errors.request');
    let connection = this.connections.get(id);
    if (!connection || connection.closed) {
      connection = new JackConnection(this.getConfig(id));
      connection.on('problem', key => this.error('CCU-Jack:', key));
      this.connections.set(id, connection);
    }
    return connection;
  }

  diagnostics() {
    return [...this.devices].map(device => device.describe());
  }

  syncConnection(id) {
    this.getConfig(id);
    if (this.stopping) throw new Error('errors.sync_offline');
    const connection = this.connections.get(id);
    if (!connection || connection.closed || !connection.connected) throw new Error('errors.sync_offline');
    return connection.syncNow();
  }

  publishDevice(device) {
    device.revision = ++this.revision;
    this.homey.api.realtime('srh_device', device.describe()).catch(() => this.error('Device UI update failed'));
  }

  async onUninit() {
    this.stopping = true;
    this.discovery.close();
    for (const device of this.devices) device.stopConnection();
    for (const connection of this.connections.values()) connection.close();
    this.connections.clear();
  }
};
