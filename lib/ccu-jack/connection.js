'use strict';

const { EventEmitter } = require('node:events');
const { createHash } = require('node:crypto');
const mqtt = require('mqtt');
const VeapClient = require('./veap');

class JackConnection extends EventEmitter {
  constructor(config, {
    connect = mqtt.connect, timeout = 10000, retryMin = 1000, retryMax = 30000,
    snapshotGrace = (config.recoveryDelay ?? 120) * 1000, snapshotInterval = 1000,
  } = {}) {
    super();
    this.config = config;
    this.veap = new VeapClient(config, { timeout });
    this.makeClient = connect;
    this.timeout = timeout;
    this.retryMin = retryMin;
    this.retryMax = retryMax;
    this.delay = retryMin;
    this.snapshotGrace = snapshotGrace;
    this.snapshotInterval = snapshotInterval;
    this.snapshotNotBefore = 0;
    this.recoveryNotBefore = 0;
    this.snapshotQueue = Promise.resolve();
    this.snapshotWait = null;
    this.watchers = new Map();
    this.client = null;
    this.connected = false;
    this.closed = false;
    this.epoch = 0;
  }

  start() {
    if (this.closed || this.client) return;
    const client = this.makeClient(this.config.mqttUrl, {
      protocolVersion: 4, clean: true, reconnectPeriod: 0, resubscribe: false,
      connectTimeout: this.timeout, keepalive: 30,
      username: this.config.username || undefined, password: this.config.password || undefined,
      ca: this.config.ca || undefined, rejectUnauthorized: true,
      queueQoSZero: false,
    });
    this.client = client;
    // Packet IDs are scoped to this client and bounded by MQTT to 1–65535.
    const received = new Map();
    client.on('error', () => this.emit('problem', 'errors.mqtt'));
    client.on('message', (topic, bytes, packet) => {
      if (this.client !== client || !this.connected || bytes.length > 262144) return;
      if (packet.qos === 1 && Number.isInteger(packet.messageId) && packet.messageId > 0 && packet.messageId <= 65535) {
        const fingerprint = createHash('sha256').update(topic).update('\0').update(bytes).digest('hex');
        // DUP can be set on the first delivery we see. Only discard a proven replay.
        if (packet.dup && received.get(packet.messageId) === fingerprint) return;
        received.set(packet.messageId, fingerprint);
      }
      let pv;
      try { pv = JSON.parse(bytes.toString('utf8')); } catch { pv = null; }
      for (const watcher of this.watchers.values()) {
        if (watcher.topics.has(topic)) watcher.onData(topic, pv, { retained: packet.retain });
      }
    });
    client.on('connect', () => {
      if (this.closed || this.client !== client) return;
      this.connected = true;
      const epoch = ++this.epoch;
      this.recoveryNotBefore = Date.now() + this.snapshotGrace;
      this.stableTimer = setTimeout(() => {
        if (this.client === client && this.connected) this.delay = this.retryMin;
      }, 30000);
      this.emit('status', true);
      for (const watcher of this.watchers.values()) this.initialize(watcher, client, epoch);
    });
    client.on('close', () => {
      if (this.client !== client) return;
      this.client = null;
      this.connected = false;
      clearTimeout(this.stableTimer);
      ++this.epoch;
      this.snapshotWait?.finish(false);
      for (const watcher of this.watchers.values()) watcher.onOffline();
      this.emit('status', false);
      client.end(true);
      if (!this.closed) {
        this.retryTimer = setTimeout(() => { this.retryTimer = null; this.start(); }, this.delay);
        this.delay = Math.min(this.retryMax, this.delay * 2);
      }
    });
  }

  initialize(watcher, client, epoch, subscribe = true) {
    // Reuse a queued or in-flight automatic read when a manual sync is requested.
    if (watcher.pending?.epoch === epoch) return watcher.pending.promise;
    const pending = { epoch };
    watcher.pending = pending;
    pending.promise = this.synchronize(watcher, client, epoch, subscribe).finally(() => {
      if (watcher.pending === pending) watcher.pending = null;
    });
    return pending.promise;
  }

  async synchronize(watcher, client, epoch, subscribe) {
    const current = () => !this.closed && this.client === client && this.epoch === epoch
      && this.watchers.get(watcher.serial) === watcher;
    try {
      if (subscribe) {
        watcher.onStart();
        await this.subscribe(client, [...watcher.topics]);
      }
      if (!current()) return;
      const values = await this.queueSnapshot(watcher, current);
      if (!values || !current()) return;
      for (const { topic, pv } of values) watcher.onData(topic, pv, { retained: true, snapshot: true });
    } catch (error) {
      if (!current()) return;
      watcher.onOffline();
      this.emit('problem', error.message.startsWith('errors.') ? error.message : 'errors.mqtt');
      // Reconnect and resynchronize once after failure, with exponential backoff.
      client.end(true);
    }
  }

  syncNow() {
    if (this.closed || !this.connected) throw new Error('errors.sync_offline');
    if (!this.watchers.size) throw new Error('errors.sync_no_devices');
    if (this.manualSync?.epoch === this.epoch) return { count: this.manualSync.count };
    const batch = { epoch: this.epoch, count: this.watchers.size };
    this.manualSync = batch;
    this.recoveryNotBefore = 0;
    // Recheck the deadline so the one-second spacing is preserved when skipping grace.
    this.snapshotWait?.finish(true);
    batch.promise = Promise.all([...this.watchers.values()]
      .map(watcher => this.initialize(watcher, this.client, this.epoch, false)))
      .finally(() => { if (this.manualSync === batch) this.manualSync = null; });
    batch.promise.catch(() => this.emit('problem', 'errors.request'));
    return { count: batch.count };
  }

  queueSnapshot(watcher, current) {
    const read = async () => {
      if (!current()) return null;
      let remaining;
      while ((remaining = Math.max(this.recoveryNotBefore, this.snapshotNotBefore) - Date.now()) > 0) {
        const ready = await new Promise(resolve => {
          const wait = {
            watcher,
            finish: proceed => {
              clearTimeout(wait.timer);
              if (this.snapshotWait === wait) this.snapshotWait = null;
              resolve(proceed && current());
            },
          };
          wait.timer = setTimeout(() => wait.finish(true), remaining);
          this.snapshotWait = wait;
        });
        if (!ready) return null;
      }
      if (!current()) return null;
      try {
        return await this.veap.snapshot(watcher.points);
      } finally {
        // Keep the queue across MQTT epochs so an old in-flight read cannot
        // overlap a new one. Recovery grace is tracked separately from pacing.
        this.snapshotNotBefore = Math.max(this.snapshotNotBefore, Date.now() + this.snapshotInterval);
      }
    };
    const result = this.snapshotQueue.then(read);
    this.snapshotQueue = result.catch(() => {});
    return result;
  }

  subscribe(client, topics) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('errors.subscribe')), this.timeout);
      client.subscribe(topics, { qos: 1 }, (error, granted) => {
        clearTimeout(timer);
        if (error || !granted || granted.length !== topics.length || granted.some(item => item.qos === 128)) {
          reject(new Error('errors.subscribe'));
        } else resolve();
      });
    });
  }

  watch(serial, points, callbacks) {
    const watcher = { serial, points, topics: new Set(points.map(point => point.topic)), ...callbacks };
    if (this.watchers.has(serial)) throw new Error('errors.duplicate');
    this.watchers.set(serial, watcher);
    if (this.connected) this.initialize(watcher, this.client, this.epoch);
    else this.start();
    return () => {
      if (this.watchers.get(serial) !== watcher) return;
      this.watchers.delete(serial);
      if (this.snapshotWait?.watcher === watcher) this.snapshotWait.finish(false);
      if (this.connected) this.client.unsubscribe([...watcher.topics], () => {});
      if (!this.watchers.size) this.close();
    };
  }

  async probe() {
    return new Promise((resolve, reject) => {
      const finish = error => {
        clearTimeout(timer);
        this.removeListener('status', onStatus);
        this.removeListener('problem', onProblem);
        this.close();
        if (error) reject(error); else resolve();
      };
      const onStatus = connected => { if (connected) finish(); };
      const onProblem = () => finish(new Error('errors.mqtt'));
      const timer = setTimeout(() => finish(new Error('errors.mqtt')), this.timeout);
      this.on('status', onStatus);
      this.on('problem', onProblem);
      this.start();
    });
  }

  close() {
    this.closed = true;
    this.connected = false;
    ++this.epoch;
    clearTimeout(this.retryTimer);
    clearTimeout(this.stableTimer);
    this.snapshotWait?.finish(false);
    this.retryTimer = null;
    const client = this.client;
    this.client = null;
    if (client) client.end(true);
    for (const watcher of this.watchers.values()) watcher.onOffline();
    this.watchers.clear();
  }
}

module.exports = JackConnection;
