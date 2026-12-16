import { formatExport } from './export.js';

const groups = [
  ['who','what','when','where','why','how'],
  ['quote','data'],
  ['right_social','right_economic','left_social','left_economic']
];

// Keep the index in article order for jumping while organizing the panel
// around the reader's questions. Both legend and passages use the same ink.
export function displayPassages(container, highlights, onJump) {
  container.replaceChildren();
  if (!highlights?.length) {
    const empty = document.createElement('p');
    empty.textContent = 'No distinct passages could be marked in this article.';
    container.append(empty);
    return;
  }
  const items = highlights.map((item,index)=>({...item,index}));
  for (const [group, kinds] of groups.entries()) {
    const rows = items.filter(item=>kinds.includes(item.kind));
    if (!rows.length) continue;
    if (group === 2) {
      const heading = document.createElement('h3');
      heading.textContent = 'Possible political framing';
      container.append(heading);
    } else {
      rows.sort((a,b)=>kinds.indexOf(a.kind) - kinds.indexOf(b.kind));
    }
    for (const {kind,text,reason,index} of rows) {
      const {label,color,ink} = globalThis.NHIMarks[kind];
      const row = document.createElement('button');
      row.className = group === 2 ? 'framing' : 'passage';
      row.dataset.index = index;
      row.type = 'button';
      const chip = document.createElement('span');
      chip.className = 'kind';
      chip.textContent = label;
      chip.style.backgroundColor = color;
      chip.style.color = ink;
      const excerpt = document.createElement('span');
      excerpt.className = 'excerpt';
      excerpt.textContent = text;
      if (group === 2 && reason) {
        const detail = document.createElement('small');
        detail.textContent = reason;
        excerpt.append(detail);
      }
      row.title = [reason,'Jump to passage'].filter(Boolean).join(' · ');
      row.onclick = () => onJump(index);
      row.append(chip,excerpt);
      container.append(row);
    }
  }
}

// Downloads are generated in the extension panel. The page cannot read the
// transcript or file. No downloads permission or remote converter is needed.
export function saveArticle(format, data) {
  const {filename,mime,content} = formatExport(format,data);
  const url = URL.createObjectURL(new Blob([content],{type:mime}));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),60000);
}
