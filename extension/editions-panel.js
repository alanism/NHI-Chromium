import { editionPlan, findEditions } from './editions.js';
import { translationBatches } from './translation-batches.js';

export function setupEditions({$,el,articleAction,readyModel,model}) {
  const button = $('#edition-find'), review = $('#edition-review'), status = $('#edition-status');
  const list = $('#edition-list'), confirm = $('#edition-confirm'), query = $('#edition-query');
  let page, plan, task, translating;
  const reader = el('dialog','','edition-reader');
  reader.ariaLabel = 'NHI Reader · Licensed edition';
  document.body.append(reader);

  function clear() {
    task?.abort();
    if (translating) chrome.runtime.sendMessage({type:'cancel',id:translating}).catch(()=>{});
    translating = task = plan = null;
    reader.close();
    reader.replaceChildren();
    review.hidden = true;
    status.textContent = query.textContent = $('#edition-recipients').textContent = '';
    button.textContent = 'Find licensed editions';
    list.replaceChildren();
  }
  function sync(next,locked) {
    if (next?.tab !== page?.tab || next?.docId !== page?.docId || next?.url !== page?.url ||
        JSON.stringify(next?.access) !== JSON.stringify(page?.access)) clear();
    page = next;
    button.disabled = confirm.disabled = !page || !!locked;
    for (const notice of list.querySelectorAll('.edition-provider')) notice.textContent = terms();
  }
  const terms = ()=>'Sends the edition’s text to '+(model()?.service || 'your Ask AI provider')+' for English translation at your API rate.';
  function link(text,url) {
    const a = el('a',text);
    a.href = url;
    a.rel = 'noopener noreferrer';
    a.target = '_blank';
    a.referrerPolicy = 'no-referrer';
    return a;
  }
  function action(text,run) {
    const b = el('button',text);
    b.type = 'button';
    b.onclick = run;
    return b;
  }
  function show(item,translation) {
    const close = action('Close',()=>reader.close());
    const heading = el('h1',translation?.[0] || item.title);
    heading.dir = 'auto';
    const credit = el('p',[item.publisher,item.language,item.credit,item.author,item.date,item.extent].filter(Boolean).join(' · '));
    const body = el('article');
    body.dir = 'auto';
    for (const paragraph of translation?.slice(1) || item.copy.paragraphs) body.append(el('p',paragraph));
    reader.replaceChildren(close,el('strong',translation ? 'English · AI translation' : 'NHI Reader'),
      heading,credit,link(item.title,item.url),link('Original · '+item.credit,item.copy.original),
      link('Source permissions',item.copy.license),body);
    reader.showModal();
    reader.scrollTop = 0;
  }
  function result(item) {
    const row = el('li'), title = el('strong',item.title);
    title.dir = 'auto';
    const match = el('small',item.offline ? 'Indexed link · live check unavailable' :
      item.confirmed ? 'Credited match' : 'Possible match · missing byline or date');
    const details = el('p',[item.publisher,item.language].join(' · '));
    const badges = el('div','','edition-badges');
    const extent = el('span',item.extent==='Unverified' ? 'Extent · Unverified' : item.extent);
    extent.title = item.extent==='Unverified' ? 'Completeness is unverified' : 'Edition type';
    extent.setAttribute('aria-label','Completeness · '+item.extent);
    const access = el('span',item.access);
    if (item.access==='Open') access.className = 'open-edition';
    badges.append(extent,access);
    row.append(match,title,details);
    const byline = item.author!==item.credit && item.author;
    row.append(el('small',['Credit · '+item.credit,byline,item.date].filter(Boolean).join(' · ')));
    row.append(badges);
    const open = link('Open source',item.url);
    open.title = item.url;
    row.append(open);
    if (item.copy) {
      row.append(action('Read in NHI',()=>show(item)));
      if (item.copy.translate) {
        const translate = action('Translate',async()=>{
          if (translating) return;
          const selected = readyModel('ask');
          if (!selected) return;
          if (notice.textContent!==terms()) {
            notice.textContent=terms();
            status.textContent='Provider changed. Review the new provider before translating.';
            return;
          }
          const id = translating = crypto.randomUUID();
          const target = page;
          translate.disabled = true;
          translate.textContent = 'Translating…';
          try {
            const {batches,join} = translationBatches([item.title,...item.copy.paragraphs]);
            const replies = [];
            for (const segments of batches) {
              await articleAction(target,'edition-source');
              if (translating!==id) return;
              const reply = await chrome.runtime.sendMessage({type:'translate',provider:selected.id,id,segments});
              if (translating!==id) return;
              if (!Array.isArray(reply?.result)) throw Error();
              replies.push(reply.result);
            }
            show(item,join(replies));
          } catch {
            if (translating===id) status.textContent = 'Translation unavailable. The source is unchanged.';
          } finally {
            if (translating===id) translating = null;
            translate.disabled = false;
            translate.textContent = 'Translate';
          }
        });
        const notice = el('small',terms(),'edition-provider');
        row.append(translate,notice);
      }
    }
    return row;
  }
  button.onclick = async()=>{
    if (task || plan) return clear();
    if (!page) return;
    clear();
    const current = task = new AbortController();
    try {
      const source = await articleAction(page,'edition-source');
      if (task!==current) return;
      const next = editionPlan(source);
      if (next.reason) {
        status.textContent = next.reason;
        return;
      }
      plan = next;
      query.textContent = plan.query || plan.story.headline;
      $('#edition-recipients').textContent = plan.query ?
        'Bing News (www.bing.com) receives only the words below. NHI checks matching article paths on '+plan.hosts.join(', ')+'.' :
        'A local match was found for the headline below. NHI will request the edition page from '+plan.hosts.join(', ')+'. No search terms sent.';
      button.textContent = 'Hide licensed editions';
      review.hidden = false;
      review.scrollIntoView({block:'nearest'});
    } catch {
      if (task===current) status.textContent = 'Search unavailable. Review the current page.';
    } finally {
      if (task===current) task = null;
    }
  };
  $('#edition-cancel').onclick = clear;
  confirm.onclick = async()=>{
    if (!plan || !page || task || review.hidden) return;
    const current = task = new AbortController();
    const target = page;
    review.hidden = true;
    button.textContent = 'Stop search';
    status.textContent = 'Checking source credits and access…';
    try {
      const fresh = editionPlan(await articleAction(target,'edition-source'));
      if (task!==current) return;
      if (JSON.stringify(fresh)!==JSON.stringify(plan)) throw Error();
      const {rows,unavailable} = await findEditions(plan,current.signal);
      if (task!==current) return;
      if (JSON.stringify(editionPlan(await articleAction(target,'edition-source')))!==JSON.stringify(plan)) throw Error();
      if (task!==current) return;
      list.replaceChildren(...rows.map(result));
      status.textContent = unavailable ? (rows.some(row=>!row.offline) ? 'Some sources were unavailable.' : 'Search unavailable. Try again later.') :
        rows.some(row=>row.confirmed) ? '' : 'No verified match found.';
      if (rows.length) $('#editions').scrollIntoView({block:'start'});
    } catch {
      if (task===current) status.textContent = 'Search unavailable. Review the current page and try again.';
    } finally {
      if (task===current) {
        task = plan = null;
        button.textContent = 'Find licensed editions';
      }
    }
  };
  window.addEventListener('pagehide',clear);
  return {sync};
}
