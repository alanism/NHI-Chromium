const names = { original:'Original', reader:'AI Reader' };
const node = (tag, text = '', cls = '') => {
  const element = document.createElement(tag);
  element.className = cls;
  element.textContent = text;
  return element;
};
const button = (label, action, cls) => {
  const control = node('button', label, cls);
  control.type = 'button';
  control.onclick = action;
  return control;
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function setupSites(container, getCurrentHost) {
  const sites = globalThis.NHISites;
  let rules, host, undo, saving = false;
  const header = node('div', '', 'site-heading');
  const restore = button('Restore defaults', () => save(() => sites.clean(), 'Default lists restored.'));
  restore.id = 'site-defaults';
  header.append(node('h1', 'Site rules'), restore);
  const hint = node('p', 'Rules include subdomains. The most specific domain takes priority.');
  hint.id = 'site-hint';

  const notice = node('div', '', 'site-notice');
  const message = node('p');
  message.setAttribute('role', 'status');
  const revert = button('Undo', async () => {
    if (!undo) return;
    const { before, after } = undo;
    await save(latest => same(latest, after) ? before : null, 'Change undone.', false);
    if (revert.hidden) restore.focus();
  });
  revert.hidden = true;
  notice.append(message, revert);
  function announce(text, error = false, previous = null) {
    undo = previous;
    message.textContent = text;
    notice.classList.toggle('error', error);
    revert.hidden = !undo;
  }

  const current = node('section');
  current.id = 'site-current';
  const currentName = node('strong');
  const currentInfo = node('p');
  const modes = node('div', '', 'site-modes');
  modes.setAttribute('role', 'group');
  modes.setAttribute('aria-label', 'Rule for this site');
  for (const mode of ['inherit', 'original', 'reader']) {
    const control = button(names[mode] || 'Inherit', () => {
      if (host) change(host, mode === 'inherit' ? null : mode);
    });
    control.dataset.mode = mode;
    modes.append(control);
  }
  current.append(node('h2', 'Current site'), currentName, modes, currentInfo);

  const form = node('form');
  const label = node('label', 'Add a domain');
  const input = node('input');
  Object.assign(input, { id:'site-domain', placeholder:'example.com', type:'text', spellcheck:false,
    autocomplete:'off', autocapitalize:'none', inputMode:'url', dir:'ltr' });
  input.setAttribute('aria-describedby', 'site-hint');
  label.htmlFor = input.id;
  const mode = node('select');
  mode.id = 'site-mode';
  mode.setAttribute('aria-label', 'Add to list');
  for (const [id, name] of Object.entries(names)) mode.add(new Option(name, id));
  const submit = node('button', 'Add', 'primary');
  submit.id = 'site-add';
  submit.type = 'submit';
  form.append(label, input, mode, submit);
  input.oninput = () => {
    input.removeAttribute('aria-invalid');
    if (notice.classList.contains('error')) announce('');
  };
  form.onsubmit = async event => {
    event.preventDefault();
    const entry = input.value;
    const domain = sites.normalize(entry);
    if (!domain) {
      input.setAttribute('aria-invalid', 'true');
      announce('Enter a domain such as example.com or paste a web address.', true);
      input.focus();
      return;
    }
    if (await change(domain, mode.value)) {
      if (entry === input.value) input.value = '';
      input.focus();
    }
  };

  const offer = node('div', '', 'site-offer');
  offer.hidden = true;
  const merge = button('', () => save(sites.upgrade, 'Added new publishers. Existing rules kept.'));
  offer.append(node('p', 'Add new publishers to AI Reader and keep your custom rules.'), merge);

  const filters = node('div', '', 'site-filters');
  const search = node('input');
  Object.assign(search, { id:'site-search', type:'search', placeholder:'Find a site',
    spellcheck:false, autocomplete:'off', autocapitalize:'none' });
  search.setAttribute('aria-label', 'Search both site lists');
  const category = node('select');
  category.id = 'site-category';
  category.setAttribute('aria-label', 'Filter by category');
  category.add(new Option('All categories', ''));
  for (const name of new Set(Object.values(sites.categories))) category.add(new Option(name));
  category.add(new Option('Other domains', 'other'));
  search.oninput = category.onchange = renderLists;
  filters.append(search, category);
  const toolbar = node('div', '', 'site-toolbar');
  toolbar.append(notice, filters);
  container.replaceChildren(header, hint, current, form, offer, toolbar);
  const lists = {};
  for (const [id, name] of Object.entries(names)) {
    const section = node('section', '', 'site-list');
    const title = node('h2', name);
    title.id = 'site-heading-' + id;
    const count = node('span');
    count.setAttribute('aria-live', 'polite');
    title.append(count);
    const list = node('ul');
    list.id = 'sites-' + id;
    list.setAttribute('aria-labelledby', title.id);
    lists[id] = { count, list };
    section.append(title, node('p', id === 'original' ?
      'Keep the site’s layout.' : 'Reader opens only on articles. Homepages and section pages stay in Original.'), list);
    container.append(section);
  }

  function update() {
    host = sites.normalize(getCurrentHost());
    current.hidden = !host;
    if (!host) return;
    const match = sites.match(host, rules);
    const explicit = match?.domain === host ? match.mode : 'inherit';
    currentName.textContent = host;
    for (const option of modes.children) option.ariaPressed = String(explicit === option.dataset.mode);
    currentInfo.textContent = !match ? 'Uses the setting for unlisted sites.' :
      explicit === 'inherit' ? `${names[match.mode]} from ${match.domain}` :
      `${names[match.mode]} applies to this site and its subdomains.`;
  }

  function display(next) {
    if (same(rules, next)) return;
    rules = next;
    const count = sites.additions(rules).length;
    offer.hidden = !count;
    merge.textContent = `Add ${count} new publisher${count === 1 ? '' : 's'}`;
    renderLists();
    update();
  }

  function renderLists() {
    if (!rules) return;
    const term = search.value.toLowerCase().replace(/\s+/g, '');
    for (const [id, { count, list }] of Object.entries(lists)) {
      const other = id === 'original' ? 'reader' : 'original';
      const domains = rules[id].filter(domain => domain.includes(term) &&
        (!category.value || (sites.categories[domain] || 'other') === category.value));
      count.textContent = term || category.value ? `${domains.length} of ${rules[id].length}` : rules[id].length;
      list.replaceChildren();
      if (!domains.length) list.append(node('li', rules[id].length ? 'No matches.' : 'No domains yet.', 'empty'));
      domains.forEach((domain, index) => {
        const row = node('li');
        const edit = async target => {
          if (!await change(domain, target)) return;
          const neighbor = list.children[index] || list.lastElementChild;
          (neighbor.querySelector(target ? '.move' : '.remove') || search).focus();
        };
        const move = button('→ ' + names[other], () => edit(other), 'move');
        move.ariaLabel = move.title = `Move ${domain} to ${names[other]}`;
        const remove = button('×', () => edit(null), 'remove');
        remove.ariaLabel = remove.title = `Remove ${domain} from ${names[id]}`;
        row.append(node('span', domain), move, remove);
        list.append(row);
      });
    }
  }

  // Multiple browser windows can have a panel open. Re-read inside the lock
  // so editing one entry preserves concurrent changes to the other list.
  async function save(transform, feedback, reversible = true) {
    if (saving) return false;
    saving = true;
    container.ariaBusy = 'true';
    async function write() {
      const before = sites.clean((await chrome.storage.local.get('siteRules')).siteRules);
      const after = transform(before);
      if (!after || same(before, after)) {
        display(before);
        announce(after ? 'These rules are already in effect.' : 'The lists changed in another window.');
        return false;
      }
      await chrome.storage.local.set({ siteRules:after });
      display(after);
      announce(feedback, false, reversible ? { before, after } : null);
      return true;
    }
    try {
      return await navigator.locks.request('nhi-site-rules', write);
    } catch {
      announce('Could not save site rules. Try again.', true);
      return false;
    } finally {
      saving = false;
      container.ariaBusy = 'false';
    }
  }
  function change(domain, target) {
    return save(latest => sites.assign(latest, domain, target),
      target ? `${domain} saved in ${names[target]}.` : `Removed the rule for ${domain}.`);
  }

  chrome.storage.local.onChanged.addListener(changes => {
    if (!changes.siteRules) return;
    const next = sites.clean(changes.siteRules.newValue);
    if (!saving && !same(rules, next)) announce('');
    display(next);
  });
  chrome.storage.local.get('siteRules').then(({ siteRules }) => {
    if (!rules) display(sites.clean(siteRules));
  }).catch(() => announce('Could not load site rules. Reopen the panel to try again.', true));
  update();
  return update;
}
