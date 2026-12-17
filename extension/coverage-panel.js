import { findCoverage, suggestedTopic } from './coverage.js';

// Search results live only for the attached story. No automatic lookups,
// no access to the chat transcript, and no page URL sent to the feed.
export function setupCoverage({$,el,render,readyModel,stillCurrent}) {
  const panel = $('#coverage'), form = $('#coverage-form'), topic = $('#coverage-topic');
  const status = $('#coverage-status'), results = $('#coverage-results'), brief = $('#coverage-brief');
  const points = $('#coverage-points'), list = $('#coverage-list');
  let target, search, summary, data;
  function stop() {
    search?.abort();
    if (summary) chrome.runtime.sendMessage({type:'cancel',id:summary}).catch(()=>{});
    search = summary = null;
  }
  function reset() {
    stop();
    target = data = null;
    results.hidden = true;
    topic.value = status.textContent = '';
    list.replaceChildren();
    points.replaceChildren();
  }
  function sync(source,locked,model) {
    const access = source?.access;
    const same = source?.docId === target?.docId && source?.tab === target?.tab && source?.url === target?.url;
    const visible = !!access || source?.reason === 'media' ||
      (same && target?.reason === 'media' && source?.reason === 'manual');
    panel.hidden = !visible;
    if (!same || !visible || JSON.stringify(target?.access) !== JSON.stringify(access)) {
      if (target) reset();
      if (!visible) return;
      target = source;
      topic.value = suggestedTopic(access ? access.topic : source.title || '');
      $('#coverage-details').open = !!access;
    }
    $('#access-label').textContent = !access ? 'Media page' :
      access.words ? 'Public preview · ' + access.words + ' words' : 'No readable preview';
    $('#access-detail').textContent = !access ? 'Only the page description is available. There is no transcript.' :
      access.words ? 'Analysis covers this excerpt only. Sign in on the original page for full access.' :
        'Complete any access check on the page, or search by topic below.';
    topic.disabled = !!search || !!summary;
    $('#coverage-search').disabled = locked || !!summary;
    $('#coverage-search').textContent = search ? 'Stop' : 'Search';
    brief.textContent = summary ? 'Stop summary' : 'Summarize with ' + (model?.label || 'Ask AI');
    brief.disabled = locked || !!search;
    brief.hidden = $('#coverage-terms').hidden = !!data?.points;
    results.hidden = !data;
  }
  function link(item) {
    const a = el('a',item.title);
    a.href = item.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.title = 'Open ' + a.hostname + ' in a new tab';
    return a;
  }
  function showResults() {
    list.replaceChildren();
    points.replaceChildren();
    for (const [index,item] of data.items.entries()) {
      const row = el('li');
      row.id = 'coverage-source-' + (index + 1);
      row.tabIndex = -1;
      const headline = link(item);
      const meta = [item.source === headline.hostname ? '' : item.source,headline.hostname,
        item.date,item.excerpt ? '' : 'Headline only'];
      row.append(headline,el('small',meta.filter(Boolean).join(' · ')));
      if (item.excerpt) row.append(el('p',item.excerpt));
      list.append(row);
    }
    if (!data.points) return;
    points.append(el('h2','From public excerpts · ' + data.label));
    for (const point of data.points) {
      const line = el('p',point.text + ' ');
      for (const id of point.sources) {
        const item = data.items[id-1];
        const row = list.children[id-1];
        const ref = el('button','[' + id + ']');
        ref.type = 'button';
        ref.setAttribute('aria-label','Show source ' + id + ' · ' + item.source);
        ref.setAttribute('aria-controls',row.id);
        ref.onclick = () => {
          row.focus({preventScroll:true});
          row.scrollIntoView({block:'nearest'});
        };
        line.append(ref);
      }
      points.append(line);
    }
  }
  form.onsubmit = async event => {
    event.preventDefault();
    if (search) {
      stop();
      status.textContent = 'Search stopped.';
      return render();
    }
    const query = topic.value.trim(), page = target;
    if (!page || summary || !query) return;
    const controller = search = new AbortController();
    data = null;
    status.textContent = 'Looking for other reporting…';
    render();
    try {
      if (!await stillCurrent(page) || controller !== search) return;
      const items = await findCoverage(query,page.url,controller.signal);
      if (!await stillCurrent(page) || search !== controller) return;
      if (!items.length) {
        status.textContent = 'No matching reports found. Try a name, place or event.';
        return;
      }
      data = {topic:query, items};
      status.textContent = '';
      showResults();
    } catch(e) {
      if (search === controller) status.textContent = e.message;
    } finally {
      if (search === controller) {
        search = null;
        render();
        if (data && !panel.hidden) results.scrollIntoView({block:'start'});
      }
    }
  };
  topic.oninput = () => {
    if (data && topic.value.trim() !== data.topic) data = null;
    status.textContent = '';
    render();
  };
  brief.onclick = async () => {
    if (summary) {
      stop();
      status.textContent = 'Summary stopped.';
      return render();
    }
    if (!data || search || data.points) return;
    const model = readyModel('ask');
    if (!model) return;
    const page = target, id = summary = crypto.randomUUID();
    status.textContent = 'Summarizing the sources below…';
    render();
    try {
      if (!await stillCurrent(page) || id !== summary) return;
      const reply = await chrome.runtime.sendMessage({type:'coverage',id,provider:model.id,
        topic:data.topic,items:data.items.map(({source,title,excerpt,date})=>({source,title,excerpt,date}))});
      if (!await stillCurrent(page) || id !== summary) return;
      if (reply?.error) throw new Error(reply.error);
      const supported = reply?.result?.points;
      if (!supported?.length) throw new Error('These excerpts do not support a reliable summary. Try another topic.');
      data = {...data,points:supported,label:model.label};
      status.textContent = '';
      showResults();
    } catch(e) {
      if (id === summary) status.textContent = e.message;
    } finally {
      if (summary === id) {
        summary = null;
        render();
        if (data?.points && !panel.hidden) results.scrollIntoView({block:'start'});
      }
    }
  };
  window.addEventListener('pagehide',stop);
  return {sync, get data(){return data;}, get busy(){return !!summary;}};
}
