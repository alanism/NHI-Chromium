// Draw at toolbar resolution so the active view can be identified by shape
// as well as color. The title names both modes for keyboard and screen readers.
function icon(reader, size) {
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d');
  ctx.scale(size / 20, size / 20);
  ctx.fillStyle = reader ? '#215aea' : '#56627a';
  ctx.beginPath();
  ctx.roundRect(0, 0, 20, 20, 4);
  ctx.fill();
  ctx.lineJoin = ctx.lineCap = 'round';
  ctx.lineWidth = 1.45;
  ctx.strokeStyle = '#fff';
  ctx.stroke(new Path2D(reader
    ? 'M10 6Q7 4 3.5 5V15Q7 14 10 16Q13 14 16.5 15V5Q13 4 10 6V16'
    : 'M4 5H16V15H4ZM4 8H16M8 8V15'));
  return ctx.getImageData(0, 0, size, size);
}
const icons = [false,true].map(active =>
  Object.fromEntries([16,20,24,32,40,48].map(size => [size,icon(active,size)])));

export async function showMode(tabId, active) {
  const title = active ? 'AI Reader · Switch to Original' : 'Original · Switch to AI Reader';
  await Promise.all([
    chrome.action.setTitle({tabId, title:title + ' (Alt+Shift+R)'}),
    chrome.action.setIcon({tabId, imageData:icons[Number(active)]}),
  ]);
}

export function openPanel(tab) {
  return chrome.sidePanel.open({windowId:tab.windowId}).then(()=>true,()=>false);
}

export async function switchMode(tab) {
  if (!tab?.id) return;
  if (!/^https?:/.test(tab.url)) return openPanel(tab);
  const state = await chrome.tabs.sendMessage(tab.id,{type:'reader'},{frameId:0}).catch(()=>null);
  if (!state) return;
  if (!state.active && !state.available && state.reason === 'access') {
    if (await openPanel(tab)) return;
    return chrome.action.setTitle({tabId:tab.id,title:'Find other reporting in Ask AI (Alt+Shift+A)'}).catch(()=>{});
  }
  await showMode(tab.id,state.active).catch(()=>{});
  if (!state.active && !state.available) {
    const title = state.pending ? 'Waiting for the next page to load' : 'No readable page text found';
    await chrome.action.setTitle({tabId:tab.id,title}).catch(()=>{});
  }
}
