'use strict';

const http = require('node:http');
const https = require('node:https');

// Some CCU firmware reports the PS-2 with its hardware suffix in the model type.
const MODEL_ALIASES = new Map([
  ['HmIP-PS-2', ['HmIP-PS-2 9YM']],
]);

class VeapClient {
  constructor(config, { timeout = 10000, maxBytes = 4 * 1024 * 1024 } = {}) {
    this.config = config;
    this.timeout = timeout;
    this.maxBytes = maxBytes;
  }

  request(path, { method = 'GET', body } = {}) {
    const url = new URL(`${this.config.restUrl}/${path.replace(/^\//, '')}`);
    const transport = url.protocol === 'https:' ? https : http;
    const data = body === undefined ? undefined : JSON.stringify(body);
    return new Promise((resolve, reject) => {
      const request = transport.request(url, {
        method,
        ca: this.config.ca || undefined,
        rejectUnauthorized: true,
        auth: this.config.username ? `${this.config.username}:${this.config.password}` : undefined,
        headers: {
          Accept: 'application/json',
          ...(data === undefined ? {} : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) }),
        },
      });
      let settled = false;
      const timer = setTimeout(() => {
        finish(new Error('errors.http_timeout'));
        request.destroy();
      }, this.timeout);
      const finish = (error, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) reject(error); else resolve(value);
      };
      request.on('error', error => finish(new Error(
        error.message === 'errors.http_timeout' ? error.message : 'errors.http',
      )));
      request.on('response', response => {
        let length = 0;
        const chunks = [];
        response.on('error', () => finish(new Error('errors.http')));
        response.on('aborted', () => finish(new Error('errors.http')));
        response.on('data', chunk => {
          length += chunk.length;
          if (length > this.maxBytes) {
            finish(new Error('errors.response'));
            request.destroy();
          }
          else chunks.push(chunk);
        });
        response.on('end', () => {
          if ([401, 403].includes(response.statusCode)) return finish(new Error('errors.auth'));
          if (response.statusCode < 200 || response.statusCode >= 300) return finish(new Error('errors.http'));
          try { finish(null, JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
          catch { finish(new Error('errors.response')); }
        });
      });
      request.end(data);
    });
  }

  async query(mask) {
    const result = await this.request(`/~query?${new URLSearchParams({ '~path': mask })}`);
    if (!Array.isArray(result)) throw new Error('errors.response');
    return result;
  }

  async discover(models = ['HmIP-SRH', 'HmIP-SLO', 'HmIP-STHO-A', 'HmIP-SWDM-2', 'HmIP-PS-2', 'HmIP-SCI', 'HmIP-WRC6']) {
    const supported = new Set([].concat(models).flatMap(model => [model, ...(MODEL_ALIASES.get(model) || [])]));
    const devices = await this.query('/device/*');
    return devices.filter(device => supported.has(device.type))
      .map(device => {
        const path = device['~path'];
        if (typeof path !== 'string' || !/^\/device\/[A-Za-z0-9_-]+$/.test(path)) {
          throw new Error('errors.response');
        }
        return { serial: path.split('/')[2], name: device.title || device.address || path.split('/')[2] };
      });
  }

  async datapoints(serial) {
    if (!/^[A-Za-z0-9_-]+$/.test(serial)) throw new Error('errors.response');
    const points = await this.query(`/device/${serial}/*/*`);
    return points.filter(point => {
      const prefix = `/device/${serial}/`;
      return typeof point['~path'] === 'string' && point['~path'].startsWith(prefix)
        && point['~path'].slice(prefix.length).split('/').length === 2
        && typeof point.mqttStatusTopic === 'string'
        && point.mqttStatusTopic.startsWith(`device/status/${serial}/`)
        && !/[+#]/.test(point.mqttStatusTopic) && !point.mqttStatusTopic.includes('\0')
        && typeof point.id === 'string' && !point.id.startsWith('$');
    }).map(point => ({
      path: point['~path'], topic: point.mqttStatusTopic, id: point.id,
      channel: point['~path'].split('/')[3], title: point.title || point.id,
      type: point.type, unit: point.unit || '', values: point.valueList || [],
      ...(Number.isInteger(point.operations) && point.operations >= 0 && point.operations <= 7
        ? { operations: point.operations } : {}),
    }));
  }

  async writeBoolean(point, value) {
    if (typeof value !== 'boolean' || point?.type !== 'BOOL'
      || !Number.isInteger(point.operations) || point.operations < 0 || point.operations > 7 || !(point.operations & 2)
      || !/^\/device\/[A-Za-z0-9_-]+\/\d+\/STATE$/.test(point.path)) {
      throw new Error('errors.no_switch');
    }
    const result = await this.request('/~exgdata', {
      method: 'PUT', body: { readPaths: [], writePVs: [{ path: point.path, pv: { v: value } }] },
    });
    if (!Array.isArray(result?.writeErrors) || result.writeErrors.length !== 1) {
      throw new Error('errors.response');
    }
    const error = result.writeErrors[0];
    if (error === null) return;
    if ([401, 403].includes(error?.code)) throw new Error('errors.auth');
    throw new Error('errors.switch_failed');
  }

  async snapshot(points) {
    // ReGa can actively query INSTALL_TEST even when it is marked readable.
    // Actions and known button events stay on MQTT, including legacy stores
    // with readable BOOL metadata or missing operations.
    const readable = points.filter(point => !['INSTALL_TEST', 'PRESS_SHORT', 'PRESS_LONG', 'PRESS_LONG_START', 'PRESS_LONG_RELEASE'].includes(point.id)
      && point.type !== 'ACTION'
      && (point.operations === undefined || (point.operations & 1) !== 0));
    if (!readable.length) return [];
    const result = await this.request('/~exgdata', {
      method: 'PUT', body: { readPaths: readable.map(point => point.path), writePVs: [] },
    });
    if (!Array.isArray(result?.readResults) || result.readResults.length !== readable.length) {
      throw new Error('errors.response');
    }
    return result.readResults.map((item, index) => ({ topic: readable[index].topic, pv: item.pv }));
  }
}

module.exports = VeapClient;
