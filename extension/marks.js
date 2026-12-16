// Shared by the isolated reader, panel, and printable exports. Keep labels
// explicit so the distinction between shades never depends on color alone.
(() => {
  const dark = '#202328';
  const mark = (label, color, ink = dark) => Object.freeze({label, color, ink});
  const fact = name => mark(name, '#ffeb79');
  globalThis.NHIMarks = Object.freeze({
    who:fact('Who'), what:fact('What'), when:fact('When'),
    where:fact('Where'), why:fact('Why'), how:fact('How'),
    quote:mark('Best quote','#ffb2da'),
    data:mark('Key data','#96edb7'),
    right_social:mark('Right · Social','#ff9f88'),
    right_economic:mark('Right · Economic','#ad2435','#ffffff'),
    left_social:mark('Left · Social','#a3d4ff'),
    left_economic:mark('Left · Economic','#2055aa','#ffffff'),
  });
})();
