'use strict';

const select = document.getElementById('connection');
const fieldset = document.getElementById('new-connection');
const status = document.getElementById('status');
const button = document.getElementById('continue');
const find = document.getElementById('find-ccus');
const use = document.getElementById('use-ccu');
const discovered = document.getElementById('discovered-ccu');
let candidates = [];
let discoveryVersion = 0;

function clearDiscovery() {
  discoveryVersion++;
  candidates = [];
  discovered.replaceChildren();
  document.getElementById('ccu-results').hidden = true;
}

find.addEventListener('click', async () => {
  const version = ++discoveryVersion;
  find.disabled = true;
  button.disabled = true;
  select.disabled = true;
  use.disabled = true;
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
    find.disabled = false;
    button.disabled = false;
    select.disabled = false;
    use.disabled = false;
  }
});

use.addEventListener('click', () => {
  const ccu = candidates[Number(discovered.value)];
  if (!ccu) return;
  for (const key of ['restUrl', 'mqttUrl', 'ccuSerial']) document.getElementById(key).value = ccu[key];
  if (!document.getElementById('name').value) document.getElementById('name').value = ccu.name;
  status.textContent = Homey.__('setup.ccu_selected');
});

Homey.setTitle(Homey.__('setup.title'));
Homey.emit('connections').then(connections => {
  for (const connection of [...connections, { id: '', name: Homey.__('setup.new_connection') }]) {
    const option = document.createElement('option');
    option.value = connection.id;
    option.textContent = connection.name;
    select.append(option);
  }
  fieldset.hidden = Boolean(select.value);
}).catch(error => { status.textContent = error.message; });

select.addEventListener('change', () => {
  fieldset.hidden = Boolean(select.value);
  clearDiscovery();
  status.textContent = '';
});
document.getElementById('connection-form').addEventListener('submit', async event => {
  event.preventDefault();
  button.disabled = true;
  find.disabled = true;
  use.disabled = true;
  select.disabled = true;
  status.textContent = Homey.__('setup.testing');
  try {
    let id = select.value;
    if (!id) {
      const config = {};
      for (const key of ['name', 'restUrl', 'mqttUrl', 'username', 'password', 'ca', 'ccuSerial']) {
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
    button.disabled = false;
    find.disabled = false;
    use.disabled = false;
    select.disabled = false;
  }
});
