'use strict';

const { createSecureContext } = require('node:tls');
const { X509Certificate } = require('node:crypto');

function normalizeConfig(input) {
  if (!input || typeof input !== 'object') throw new Error('errors.config');
  const config = {};
  for (const key of ['name', 'restUrl', 'mqttUrl', 'username', 'password', 'ca']) {
    const value = input[key] ?? '';
    if (typeof value !== 'string' || value.length > (key === 'ca' ? 65536 : 2048)) {
      throw new Error('errors.config');
    }
    config[key] = key === 'password' ? value : value.trim();
  }
  config.ccuSerial = input.ccuSerial ?? '';
  config.recoveryDelay = input.recoveryDelay === undefined ? 120 : input.recoveryDelay;
  if (!Number.isInteger(config.recoveryDelay) || config.recoveryDelay < 0 || config.recoveryDelay > 3600) {
    throw new Error('errors.recovery_delay');
  }
  if (typeof config.ccuSerial !== 'string'
    || (config.ccuSerial !== '' && !/^[A-Za-z0-9_-]{1,64}$/.test(config.ccuSerial))) {
    throw new Error('errors.config');
  }
  for (const [key, protocols] of [['restUrl', ['http:', 'https:']], ['mqttUrl', ['mqtt:', 'mqtts:']]]) {
    let url;
    try { url = new URL(config[key]); } catch { throw new Error('errors.config'); }
    if (!protocols.includes(url.protocol) || !url.hostname || url.username || url.password
      || url.search || url.hash || (key === 'mqttUrl' && url.pathname && url.pathname !== '/')) {
      throw new Error('errors.config');
    }
    config[key] = url.toString().replace(/\/$/, '');
  }
  if (config.ca) {
    if (config.ca.includes('PRIVATE KEY')) throw new Error('errors.certificate');
    try {
      new X509Certificate(config.ca);
      createSecureContext({ ca: config.ca });
    } catch { throw new Error('errors.certificate'); }
  }
  config.name ||= new URL(config.restUrl).hostname;
  if ((config.password && !config.username) || config.username.includes(':')) throw new Error('errors.config');
  return config;
}

function publicConfig({ password, ...config }) {
  return { ...config, hasPassword: Boolean(password) };
}

function discoverySuggestion(ccu, previous) {
  const rest = new URL(previous?.restUrl || `https://${ccu.address}:2122`);
  const mqtt = new URL(previous?.mqttUrl || `mqtts://${ccu.address}:8883`);
  const oldHost = rest.hostname;
  rest.hostname = ccu.address;
  // A separately hosted broker must keep its own address.
  if (mqtt.hostname.toLowerCase() === oldHost.toLowerCase()) mqtt.hostname = ccu.address;
  return {
    ...ccu, ccuSerial: ccu.serial, name: previous?.name || `CCU3 (${ccu.serial})`,
    restUrl: rest.toString().replace(/\/$/, ''), mqttUrl: mqtt.toString().replace(/\/$/, ''),
  };
}

module.exports = { normalizeConfig, publicConfig, discoverySuggestion };
