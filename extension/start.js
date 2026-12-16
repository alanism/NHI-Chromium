import { fonts } from './catalogue.js';
const art = document.querySelector('.book');
for (let i = 0; i < 28; i++) {
  const t = i / 27;
  const x = 36 + t * 130, y = -10 + 82*t;
  const path = document.createElementNS(art.namespaceURI,'path');
  path.setAttribute('d',[-1,1].map(s => `M0 139 Q${s*x*.5} ${y+38} ${s*x} ${y} l${-s*16} 60 Q${s*x*.45} ${80+t*42} 0 139`).join(' '));
  path.setAttribute('fill','none');
  path.setAttribute('stroke','currentColor');
  path.setAttribute('stroke-width',.95);
  art.append(path);
}
document.querySelector('time').textContent = new Date().toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric'});
document.querySelector('form').addEventListener('submit',event=>{
  event.preventDefault();
  const text = document.querySelector('input').value.trim();
  if (!text) return;
  if (/^(?:https?:\/\/|localhost[:/]|[^\s./]+\.[^\s]+)/i.test(text) && !/\s/.test(text)) {
    try {
      const url = new URL(/^https?:\/\//i.test(text) ? text : (text.startsWith('localhost') ? 'http://' : 'https://') + text);
      if (['http:','https:'].includes(url.protocol)) return location.assign(url.href);
    } catch {}
  }
  chrome.search.query({text});
});
document.querySelector('#panel').onclick = () => chrome.sidePanel.open({windowId:chrome.windows.WINDOW_ID_CURRENT});
chrome.commands.getAll().then(commands => {
  if (commands.some(c => c.name === 'panel' && !c.shortcut)) {
    window.addEventListener('keydown', event => {
      if (event.isTrusted && event.altKey && event.shiftKey && !event.metaKey && !event.ctrlKey &&
          event.code === 'KeyA' && !event.repeat) document.querySelector('#panel').click();
    });
  }
});
function update({readerSettings}) {
  const face = fonts.find(f=>f.id === readerSettings?.fontId) || fonts[0];
  document.querySelector('#typeface').textContent = (readerSettings?.auto === false ? 'Manual reader' : 'Automatic reader') + '  ·  ' + face.name;
}
chrome.storage.local.get('readerSettings').then(update);
chrome.storage.local.onChanged.addListener(()=>chrome.storage.local.get('readerSettings').then(update));
