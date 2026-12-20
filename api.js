'use strict';

async function localized(homey, operation) {
  try { return await operation(); }
  catch (error) {
    throw new Error(homey.__(error.message.startsWith('errors.') ? error.message : 'errors.request'), { cause: error });
  }
}

module.exports = {
  async getConnections({ homey }) {
    return homey.app.listConnections();
  },
  async saveConnection({ homey, body }) {
    return localized(homey, () => homey.app.saveConnection(body));
  },
  async deleteConnection({ homey, params }) {
    return localized(homey, () => homey.app.deleteConnection(params.id));
  },
  async getDevices({ homey }) {
    return homey.app.diagnostics();
  },
};
