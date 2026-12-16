import { defaultProviders } from './model-defaults.js';

const $ = id => document.getElementById(id);
const services = {
  openai: ['OpenAI', 'OPENAI_API_KEY'],
  anthropic: ['Anthropic', 'ANTHROPIC_API_KEY'],
  'meta-ember': ['Meta', 'META_API_KEY'],
  deepseek: ['DeepSeek', 'DEEPSEEK_API_KEY'],
};
const names = {
  'gpt-6.2-sol':'GPT-6.2 Sol',
  'claude-sonnet-5-5':'Claude Sonnet 5.5',
  'muse-ember-1.1':'Muse Ember 1.1',
  'deepseek-flash':'V4.1 Flash',
};

// Ignore the old shared preference. Keep each open panel's choices local so
// a change in a different window can't redirect the next request in this one.
export function setupModels({askProvider = defaultProviders.ask, highlightProvider = defaultProviders.highlight}, onChange) {
  const choices = {ask:askProvider, highlight:highlightProvider};
  const controls = {ask:[$('ask-provider'), $('model')], highlight:[$('highlight-provider')]};
  const keys = new Map();
  let providers = [], editing, storage, connecting = false, busy = false;
  const current = task => providers.find(p=>p.id === choices[task]);
  const edited = () => providers.find(p=>p.id === editing);

  function lock(value) {
    busy = value;
    const disabled = busy || connecting || !providers.length;
    for (const group of Object.values(controls)) {
      for (const select of group) select.disabled = disabled;
    }
    for (const button of keys.values()) button.disabled = disabled;
    for (const control of $('key-form').elements) control.disabled = disabled;
  }

  function keyOptions() {
    const {id, configured, sessionKey, savedKey} = edited();
    const save = storage === 'ready' && $('remember-key').checked;
    $('key-form').querySelector('.primary').textContent = save
      ? (savedKey ? 'Replace saved key' : 'Save key') : 'Use for this session';
    $('forget').hidden = !sessionKey && !savedKey;
    $('forget').textContent = sessionKey
      ? (savedKey ? 'Use saved key' : 'Forget session key') : 'Forget saved key';
    const detail = save ? 'NHI encrypts your key locally and uses it after you restart.'
      : savedKey ? 'This key temporarily overrides your saved key until you quit NHI.'
      : 'NHI forgets this key when you quit.';
    const env = configured && !sessionKey && !savedKey ? ' Currently using ' + services[id][1] + '.' : '';
    $('credentials').textContent = detail + env;
  }
  $('remember-key').onchange = keyOptions;

  function editKey(id) {
    editing = id;
    $('key').value = '';
    $('notice').textContent = '';
    $('key-error').textContent = '';
    for (const [service, button] of keys) button.ariaExpanded = String(service === id);
    const form = $('key-form');
    form.hidden = !id;
    $('forget').hidden = true;
    if (!id) return;
    const [service] = services[id];
    keys.get(id).after(form);
    $('key').placeholder = $('key').ariaLabel = service + ' API key';
    $('remember-option').hidden = storage !== 'ready';
    $('remember-key').checked = storage === 'ready';
    keyOptions();
    const help = {
      openai: $('decisions').checked ? 'Automatic Reader uses this key for OpenAI Decisions when a page needs an extra check.' : '',
      deepseek: 'DeepSeek Flash follows the latest Flash release. Thinking mode is off for faster replies.',
      'meta-ember': 'Ember uses Standard pricing and low reasoning effort for reading and highlighting.',
    };
    $('provider-help').hidden = !help[id];
    $('provider-help').textContent = help[id] || '';
    $('key').focus();
  }

  function render() {
    for (const [task, group] of Object.entries(controls)) {
      const selected = current(task);
      for (const select of group) {
        select.replaceChildren();
        if (!selected) {
          const placeholder = new Option('Choose a model', '');
          placeholder.hidden = placeholder.disabled = true;
          select.add(placeholder);
        }
        for (const p of providers) select.add(new Option(p.service + ' · ' + p.label, p.id));
        select.value = selected?.id ?? '';
        select.title = selected ? (task === 'ask' ? 'Ask AI' : 'Highlighter') + ' · ' + selected.model : 'Choose a model';
      }
    }
    $('model-notice').textContent = current('ask') && current('highlight') ? '' :
      'A saved model is unavailable. Choose a replacement to use that action.';
    const ask = current('ask');
    $('connection').classList.toggle('setup', !!ask && !ask.configured);
    $('connection').textContent = ask && !ask.configured ? 'Add key' : 'Settings';
    $('connection').title = ask && !ask.configured ? 'Add a key for ' + ask.service : 'Model defaults and API keys';
    $('key-storage-status').textContent = storage === 'ready' ? '' : storage === 'locked'
      ? 'NHI couldn’t unlock saved keys. You can use a temporary key for this session. Your saved keys will stay unchanged.'
      : 'Secure storage is unavailable. You can use a key for this session only.';
    for (const {id, service, configured, sessionKey, savedKey} of providers) {
      if (!keys.has(id)) {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.keyProvider = id;
        button.setAttribute('aria-controls', 'key-form');
        button.ariaExpanded = 'false';
        button.append(service, document.createElement('span'));
        button.onclick = () => editKey(editing === id ? undefined : id);
        $('key-list').append(button);
        keys.set(id, button);
      }
      const button = keys.get(id);
      button.classList.toggle('configured', configured);
      button.lastElementChild.textContent = configured
        ? sessionKey ? 'This session' : savedKey ? 'Saved on device' : 'Environment'
        : storage === 'locked' ? 'Use temporary key' : 'Add key';
    }
    onChange();
  }

  for (const [task, group] of Object.entries(controls)) {
    for (const select of group) select.onchange = () => {
      if (connecting || busy || !providers.some(p=>p.id === select.value)) {
        select.value = current(task)?.id ?? '';
        return;
      }
      choices[task] = select.value;
      editKey();
      render();
      // Only write the changed task. Other windows can have different selections.
      chrome.storage.local.set({[task + 'Provider']:choices[task]}).catch(() => {
        $('model-notice').textContent = 'Could not save this choice. It applies only to this panel.';
      });
    };
  }

  async function connect(config) {
    if (connecting || (config && (!editing || busy))) return false;
    const provider = editing;
    // Removing a session override restores the saved key. Only a separate
    // explicit "Forget saved key" action can remove a persistent credential.
    const device = config && storage === 'ready' &&
      (config.key ? $('remember-key').checked : !edited().sessionKey && edited().savedKey);
    connecting = true;
    lock(busy);
    try {
      if (config) $('key').value = '';
      const message = config ? {type:'configure', provider, key:config.key, storage:device ? 'device' : 'session'} : {type:'status'};
      const reply = await chrome.runtime.sendMessage(message);
      if (reply?.error) throw new Error(reply.error);
      const status = reply?.result;
      if (!Object.keys(services).every(id=>status?.providers?.some(p=>p.id === id))) {
        throw new Error('Restart your browser to load the AI providers.');
      }
      storage = status.storage;
      providers = status.providers.filter(p=>Object.hasOwn(services,p.id))
        .map(p=>({...p, service:services[p.id][0], label:names[p.model] || p.model}));
      if (config) editKey();
      render();
      $('agent-on').hidden = !status.agents;
      const agentHint = chrome.runtime.getManifest().chrome_url_overrides?.newtab
        ? 'Off. Quit NHI and launch nhi-chromium --agents to allow local controls.'
        : 'Off in this browser. Use the standalone NHI app for local agent control.';
      $('agent').textContent = status.agentError || (status.agents ?
        'On. Local processes running as your user can read and control web tabs.' : agentHint);
      $('notice').textContent = config ? services[provider][0] + (device
        ? (config.key ? ' key saved on this device.' : ' saved key removed.')
        : (config.key ? ' key set for this session.' : ' session key removed.')) : '';
      return true;
    } catch (error) {
      if (!providers.length) $('connection').textContent = 'Check settings';
      $(config && editing ? 'key-error' : 'notice').textContent = error.message;
      return false;
    } finally {
      connecting = false;
      lock(busy);
    }
  }

  async function openSettings(task) {
    editKey();
    $('settings').scrollTop = 0;
    if (!await connect() || $('settings').hidden || !task || busy) return;
    const selected = current(task);
    if (!selected) controls[task][0].focus();
    else if (!selected.configured) editKey(selected.id);
  }
  return {connect, lock, current, openSettings, closeKey:() => editKey()};
}
