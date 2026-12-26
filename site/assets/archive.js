const SHOWN = 3;

export function matchRelease({ name, summary, titles }, query) {
  if (!query) return [];
  const found = [...new Set(titles)].filter(title => title.toLowerCase().includes(query));
  if (found.length) return found;
  return `${name} ${summary}`.toLowerCase().includes(query) ? [] : null;
}

function mark(text, query) {
  const at = text.toLowerCase().indexOf(query);
  if (at < 0) return [text];
  const hit = document.createElement('mark');
  hit.textContent = text.slice(at, at + query.length);
  return [text.slice(0, at), hit, text.slice(at + query.length)];
}

export function startArchive(archive) {
  const rows = [...archive.querySelectorAll('.row')].map(element => {
    const text = element.querySelector('.row-text');
    return { element, text, kind: element.dataset.kind, name: element.dataset.name, summary: text.textContent, titles: JSON.parse(element.dataset.titles) };
  });
  const lines = [...archive.querySelectorAll('.line')];
  const filters = [...archive.querySelectorAll('[data-filter]')];
  const search = archive.querySelector('input');
  const count = archive.querySelector('[data-count]');
  const nothing = archive.querySelector('.nothing');
  const everything = count.textContent;
  let kind = 'all';

  function update() {
    const query = search.value.trim().toLowerCase();
    let shown = 0;
    for (const row of rows) {
      const found = matchRelease(row, query);
      const visible = found !== null && (kind === 'all' || row.kind === kind);
      row.element.hidden = !visible;
      if (visible) shown++;
      const text = found?.length ? found.slice(0, SHOWN).join(', ') : row.summary;
      row.text.replaceChildren(...(query ? mark(text, query) : [text]));
    }
    for (const line of lines) line.hidden = !line.querySelector('.row:not([hidden])');
    for (const button of filters) button.setAttribute('aria-pressed', button.dataset.filter === kind);
    count.textContent = query || kind !== 'all' ? `${shown} ${shown === 1 ? 'release' : 'releases'}` : everything;
    nothing.hidden = shown > 0;
  }

  for (const button of filters) {
    button.addEventListener('click', () => {
      kind = button.dataset.filter;
      update();
    });
  }
  search.addEventListener('input', update);
  archive.querySelector('.tools').hidden = false;
}