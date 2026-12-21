'use strict';

const select = document.getElementById('connection');
const fieldset = document.getElementById('new-connection');
const savedHint = document.getElementById('saved-connection-hint');
const discoveryControls = document.getElementById('connection-discovery');
const status = document.getElementById('status');
const button = document.getElementById('continue');
const find = document.getElementById('find-ccus');
const use = document.getElementById('use-ccu');
const discovered = document.getElementById('discovered-ccu');
const fields = ['name', 'restUrl', 'mqttUrl', 'username', 'password', 'ca', 'ccuSerial'];
let connections = [];
let candidates = [];
let discoveryVersion = 0;

function clearDiscovery() {
  discoveryVersion++;
  candidates = [];
  discovered.replaceChildren();
  document.getElementById('ccu-results').hidden = true;
}

function showConnection() {
  const config = connections.find(connection => connection.id === select.value);
  for (const key of fields) {
    const input = document.getElementById(key);
    input.value = key === 'password' ? '' : (config?.[key] || '');
    input.readOnly = key === 'ccuSerial' || Boolean(config);
  }
  document.getElementById('password').placeholder = config
    ? Homey.__(config.hasPassword ? 'setup.saved_password' : 'setup.no_saved_password') : '';
  savedHint.textContent = config ? Homey.__('setup.saved_connection_hint') : '';
  savedHint.hidden = !config;
  discoveryControls.hidden = Boolean(config);
  fieldset.hidden = false;
  clearDiscovery();
  status.textContent = '';
}

function busy(value) {
  for (const control of [button, find, use, select]) control.disabled = value;
  fieldset.disabled = value;
}

find.addEventListener('click', async () => {
  if (select.value) return;
  const version = ++discoveryVersion;
  busy(true);
  status.textContent = Homey.__('setup.searching_ccus');
  try {
    const results = await Homey.emit('discover_ccus');
    if (version !== discoveryVersion) return;
    candidates = results;
    discovered.replaceChildren();
    for (const [index, ccu] of candidates.entries()) {
      const option = document.createElement('option');
      option.value = String(index);
      option.textContent = `${ccu.type} · ${ccu.serial} · ${ccu.address}`;
      discovered.append(option);
    }
    document.getElementById('ccu-results').hidden = candidates.length === 0;
    status.textContent = Homey.__(candidates.length ? 'setup.ccus_found' : 'setup.ccus_empty', { count: candidates.length });
  } catch (error) {
    if (version === discoveryVersion) { clearDiscovery(); status.textContent = error.message; }
  } finally {
    busy(false);
  }
});

use.addEventListener('click', () => {
  if (select.value) return;
  const ccu = candidates[Number(discovered.value)];
  if (!ccu) return;
  for (const key of ['restUrl', 'mqttUrl', 'ccuSerial']) document.getElementById(key).value = ccu[key];
  if (!document.getElementById('name').value) document.getElementById('name').value = ccu.name;
  status.textContent = Homey.__('setup.ccu_selected');
});

Homey.setTitle(Homey.__('setup.title'));
busy(true);
Homey.emit('connections').then(saved => {
  connections = saved;
  for (const connection of [...connections, { id: '', name: Homey.__('setup.new_connection') }]) {
    const option = document.createElement('option');
    option.value = connection.id;
    option.textContent = connection.name;
    select.append(option);
  }
  showConnection();
}).catch(error => { status.textContent = error.message; }).finally(() => busy(false));

select.addEventListener('change', showConnection);
document.getElementById('connection-form').addEventListener('submit', async event => {
  event.preventDefault();
  busy(true);
  status.textContent = Homey.__('setup.testing');
  try {
    let id = select.value;
    if (!id) {
      const config = {};
      for (const key of fields) {
        config[key] = document.getElementById(key).value;
      }
      id = (await Homey.emit('save_connection', config)).id;
      document.getElementById('password').value = '';
    }
    await Homey.emit('select_connection', id);
    await Homey.showView('list_devices');
  } catch (error) {
    status.textContent = error.message;
  } finally {
    busy(false);
  }
});
