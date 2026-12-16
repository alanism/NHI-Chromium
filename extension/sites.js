// Shared by the panel and content scripts. A missing key uses the starter
// lists. Explicitly empty lists stay empty across restarts.
(() => {
  // Keep the directory local. Each domain includes its subdomains.
  const groups = {
    'US news & politics': [
      'abcnews.go.com', 'apnews.com', 'axios.com', 'boston.com', 'cbsnews.com',
      'chicagotribune.com', 'cnn.com', 'foxnews.com', 'huffpost.com', 'latimes.com',
      'nbcnews.com', 'newsnationnow.com', 'newsweek.com', 'npr.com', 'npr.org',
      'nypost.com', 'nytimes.com', 'pbs.org', 'politico.com', 'propublica.org',
      'thehill.com', 'time.com', 'usatoday.com', 'vox.com', 'washingtonpost.com',
    ],
    'International': [
      'abc.net.au', 'aljazeera.com', 'bbc.co.uk', 'bbc.com', 'cbc.ca',
      'channelnewsasia.com', 'dailymaverick.co.za', 'dw.com', 'elpais.com', 'france24.com',
      'japantimes.co.jp', 'lemonde.fr', 'reuters.com', 'scmp.com', 'spiegel.de',
      'straitstimes.com', 'theguardian.com', 'thehindu.com', 'vietnamnews.vn', 'vnexpress.net',
    ],
    'Business & finance': [
      'barrons.com', 'bloomberg.com', 'businessinsider.com', 'cnbc.com', 'economist.com',
      'fastcompany.com', 'forbes.com', 'fortune.com', 'ft.com', 'hbr.org',
      'marketwatch.com', 'nikkei.com', 'qz.com', 'theinformation.com', 'wsj.com',
    ],
    'Technology & AI': [
      '404media.co', 'arstechnica.com', 'engadget.com', 'geekwire.com', 'gizmodo.com',
      'hackernoon.com', 'mashable.com', 'pcmag.com', 'techcrunch.com', 'technologyreview.com',
      'theregister.com', 'theverge.com', 'venturebeat.com', 'wired.com', 'zdnet.com',
    ],
    'Science & research': [
      'livescience.com', 'nationalgeographic.com', 'nature.com', 'newscientist.com', 'quantamagazine.org',
      'science.org', 'sciencenews.org', 'scientificamerican.com', 'smithsonianmag.com', 'statnews.com',
    ],
    'Culture & long reads': [
      'aeon.co', 'foreignaffairs.com', 'lrb.co.uk', 'newyorker.com', 'nybooks.com',
      'nymag.com', 'rollingstone.com', 'slate.com', 'theatlantic.com', 'vulture.com',
    ],
    'Publishing platforms': [
      'beehiiv.com', 'ghost.io', 'medium.com', 'substack.com', 'wordpress.com',
    ],
  };
  const categories = Object.freeze(Object.fromEntries(Object.entries(groups).flatMap(
    ([group, domains]) => domains.map(domain => [domain, group]))));
  const defaults = Object.freeze({
    original: Object.freeze(['reddit.com']),
    reader: Object.freeze(Object.keys(categories).sort()),
    publisherVersion: 2,
  });
  const previous = new Set([
    'apnews.com', 'bbc.co.uk', 'bbc.com', 'bloomberg.com', 'cnn.com',
    'economist.com', 'ft.com', 'npr.com', 'npr.org', 'nytimes.com',
    'reuters.com', 'substack.com', 'theatlantic.com', 'theguardian.com',
    'washingtonpost.com', 'wired.com', 'wsj.com',
  ]);

  // Use the browser's IDNA conversion. A pasted page address stores only its
  // hostname, with no path, query string, port or credentials.
  function normalize(input) {
    if (typeof input !== 'string') return null;
    const value = input.trim();
    if (!value || /[\s\\\x00-\x1f\x7f]/.test(value)) return null;
    const address = /^https?:\/\//i.test(value);
    const authority = value.replace(/^https?:\/\//i, '').split(/[/?#]/, 1)[0];
    if (!authority || /[@%*]/.test(authority) || authority.endsWith(':')) return null;
    let host;
    try {
      host = new URL(address ? value : 'https://' + value).hostname.replace(/\.$/, '');
    } catch { return null; }
    if (host === 'localhost' || host.startsWith('[')) return host;
    if (host.length > 253 || !host.includes('.')) return null;
    if (/^\d+(?:\.\d+){3}$/.test(host)) {
      // Reject ambiguous shorthand and alternate-base numeric addresses.
      return authority.split(':')[0].replace(/\.$/, '') === host ? host : null;
    }
    const labels = host.split('.');
    return labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ? host : null;
  }

  function additions(rules) {
    if (rules.publisherVersion !== 1 || !rules.reader.length) return [];
    return defaults.reader.filter(domain => !previous.has(domain) && !lookup(domain, rules));
  }

  function upgrade(rules) {
    return { ...rules, reader:[...rules.reader, ...additions(rules)].sort(), publisherVersion:defaults.publisherVersion };
  }

  function clean(rules) {
    const list = mode => Array.isArray(rules?.[mode]) ? rules[mode] : defaults[mode];
    const domains = mode => new Set(list(mode).map(domain =>
      typeof domain === 'string' && Object.hasOwn(categories, domain) ? domain : normalize(domain)).filter(Boolean));
    const original = domains('original');
    const reader = domains('reader');
    const unchanged = rules?.publisherVersion == null && reader.size === previous.size &&
      [...reader].every(domain => previous.has(domain));
    // Resolve malformed stored ties conservatively. Editing a domain moves it.
    for (const host of original) reader.delete(host);
    const next = { original:[...original].sort(), reader:[...reader].sort(),
      publisherVersion:rules?.publisherVersion ?? (Array.isArray(rules?.reader) ? 1 : defaults.publisherVersion) };
    // Old panels saved both lists even when only Original changed. Expand an
    // untouched starter list once. Customized lists can opt in from Sites.
    return unchanged ? upgrade(next) : next;
  }

  function match(hostname, rules) {
    const host = normalize(hostname);
    if (!host) return null;
    return lookup(host, !rules || rules === defaults ? defaults : clean(rules));
  }

  function lookup(host, lists) {
    const exact = host.startsWith('[') || /^\d+(?:\.\d+){3}$/.test(host);
    let domain = host;
    while (domain) {
      for (const mode of ['original', 'reader']) {
        if (lists[mode].includes(domain)) return { mode, domain };
      }
      if (exact || !domain.includes('.')) break;
      domain = domain.slice(domain.indexOf('.') + 1);
    }
    return null;
  }

  function assign(rules, value, mode) {
    const domain = normalize(value);
    if (!domain || !['original', 'reader', null].includes(mode)) throw new Error('Invalid site rule.');
    const next = clean(rules);
    for (const key of ['original', 'reader']) next[key] = next[key].filter(item => item !== domain);
    if (mode) {
      next[mode].push(domain);
      next[mode].sort();
    }
    return next;
  }

  const resolve = (hostname, rules) => match(hostname, rules)?.mode ?? null;
  globalThis.NHISites = Object.freeze({ defaults, categories, normalize, clean, match, resolve, assign, additions, upgrade });
})();
