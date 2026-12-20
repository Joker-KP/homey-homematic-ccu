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

module.exports = { normalizeConfig, publicConfig };
