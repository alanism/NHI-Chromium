// Send only the selected face into the isolated world. Fonts are never
// published as web_accessible_resources, even on sites with a permissive CSP.
(() => {
  const loading = new Map();
  const family = (id = 'sans') => '"NHI-' + id + '","NHI-sans",system-ui,sans-serif';
  function loadFamily(id) {
    if (!loading.has(id)) loading.set(id, (async () => {
      const faces = await chrome.runtime.sendMessage({type:'font', id});
      if (!faces?.length) throw new Error('Font unavailable');
      await Promise.all(faces.map(async ({data, weight, style, unicodeRange}) => {
        const bytes = Uint8Array.from(atob(data), ch => ch.charCodeAt(0));
        const face = new FontFace('NHI-' + id, bytes, {weight:String(weight), style, unicodeRange});
        document.fonts.add(await face.load());
      }));
    })().catch(error => { loading.delete(id); throw error; }));
    return loading.get(id);
  }
  globalThis.NHIFonts = {
    family,
    load: (id = 'sans') => Promise.all([...new Set(['sans', 'mono', id])].map(loadFamily))
  };
})();
