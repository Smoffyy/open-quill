import { REPO, createMarkdown, escapeHtml, idOf } from './markdown.js';
import { imageFinder } from './images.js';

const BRAND = 'Open Quill';
const KINDS = { major: 'Major release', update: 'Update', patch: 'Patch' };
const FILTERS = [['all', 'All'], ['major', 'Major'], ['update', 'Updates'], ['patch', 'Patches']];
const POLICY = "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'none'";

const format = (options) => {
  const formatter = new Intl.DateTimeFormat('en', { ...options, timeZone: 'UTC' });
  return (date) => (date ? formatter.format(new Date(date)) : '');
};
const longDate = format({ dateStyle: 'long' });
const shortDate = format({ year: 'numeric', month: 'short', day: 'numeric' });

const numberOf = (index) => String(index + 1).padStart(2, '0');
const attribute = (value) => escapeHtml(JSON.stringify(value));
const away = (href, text, className = '') => `<a${className && ` class="${className}"`} href="${href}" target="_blank" rel="noopener noreferrer">${text}</a>`;
const nameOf = (release) => `${BRAND} ${release.kind === 'major' ? release.line : release.version}`;

export function createPages({ base, assets, address, releases }) {
  const pathOf = (release) => `${base}${release.slug}/`;
  const photoOf = (release) => ({ ...release.photo, src: pathOf(release) + release.photo.src, small: pathOf(release) + release.photo.small });

  const brand = `<a class="brand" href="${base}"><img class="day" src="${assets}mark-light.svg" alt="" /><img class="night" src="${assets}mark-dark.svg" alt="" />${BRAND}</a>`;
  const themes = `<div class="switch themes" role="group" aria-label="Theme" hidden><button type="button" data-theme-choice="light">Day</button><button type="button" data-theme-choice="dark">Night</button></div>`;
  const links = `<a class="pill" href="${base}#releases">Releases</a>${away(`${REPO}/tree/main/docs`, 'Docs', 'pill')}${away(REPO, 'GitHub', 'pill')}`;

  const bar = (where) => `<div class="bar">${brand}<div class="where" data-where>${where}</div><nav aria-label="Site">${links}${themes}</nav></div>`;

  const footer = (note = '') => `<footer class="foot">
<nav aria-label="More">${away(`${REPO}/tree/main/docs`, 'Documentation')}${away(REPO, 'GitHub')}${away(`${REPO}/blob/main/CHANGELOG.md`, 'Changelog')}${away(`${REPO}/blob/main/LICENSE`, 'MIT License')}</nav>
${note && `<p>${escapeHtml(note)}</p>`}
</footer>`;

  function hero(photo, className, text) {
    return `<header class="hero ${className}">
<div class="film" data-look="${attribute(photo.look)}" aria-hidden="true"><picture><source media="(max-width: 820px)" srcset="${photo.small}" /><img src="${photo.src}" alt="" /></picture><canvas></canvas></div>
<div class="hero-bar">${brand}<nav aria-label="Site">${links}</nav></div>
<div class="hero-text">${text}</div>
${themes}
</header>`;
  }

  function row(release) {
    return `<a class="row ${release.kind}" href="${pathOf(release)}" data-kind="${release.kind}" data-name="${escapeHtml(`${release.version} ${release.codename}`)}" data-titles="${attribute(release.titles)}">
<span class="row-version">${release.version}</span><span class="row-text">${escapeHtml(release.summary)}</span><span class="row-kind">${KINDS[release.kind]}</span><span class="row-date">${shortDate(release.date) || 'In development'}</span></a>`;
  }

  function archive() {
    const lines = [...new Set(releases.map(r => r.line))];
    const groups = lines.map(line => {
      const rows = releases.filter(r => r.line === line);
      const lead = rows.find(r => r.kind === 'major');
      const photo = lead?.photo && photoOf(lead);
      return `<section class="line">
<div class="line-name"><h3>${line}</h3>${lead?.codename ? `<p>${escapeHtml(lead.codename)}</p>` : ''}${photo ? `<a href="${pathOf(lead)}" tabindex="-1" aria-hidden="true"><img src="${photo.small}" alt="" loading="lazy" /></a>` : ''}</div>
<div class="rows">${rows.map(row).join('\n')}</div>
</section>`;
    });
    return `<section class="archive" id="releases">
<div class="archive-head"><div><h2>All releases</h2><p data-count>${releases.length} releases, back to ${longDate(releases.at(-1).date)}</p></div>
<div class="tools" hidden><div class="switch" role="group" aria-label="Kind">${FILTERS.map(([id, label], i) => `<button type="button" data-filter="${id}" aria-pressed="${!i}">${label}</button>`).join('')}</div><input type="search" placeholder="Search every release" aria-label="Search every release" /></div></div>
${groups.join('\n')}
<p class="nothing" hidden>No release matches that.</p>
</section>`;
  }

  function homePage({ meta, body }, folder, missing = false) {
    const newest = releases.find(r => r.photo);
    const markdown = createMarkdown(imageFinder(folder, base, 'site/home.md'));
    const sections = markdown.sections(body).map(({ id, title, lead, items }) => `<section id="${id}">
<div class="prose"><h2>${escapeHtml(title)}</h2>${lead}</div>
${items.length ? `<div class="cards">${items.map(item => `<div class="card"><h3>${escapeHtml(item.title)}</h3>${item.html}</div>`).join('')}</div>` : ''}
</section>`);
    const text = `<h1>${escapeHtml(meta.title)}</h1>
<p class="hero-summary">${escapeHtml(meta.summary)}</p>
<div class="actions"><a class="button" href="#install">Install</a><a class="button quiet" href="${pathOf(newest)}">What’s new in ${newest.line}</a></div>`;
    return page({
      title: `${meta.title}: ${meta.tagline}`, description: meta.summary, path: '', image: photoOf(newest).small,
      content: `${hero(photoOf(newest), 'home', text)}
${bar('')}
<main class="landing">
${missing ? '<p class="missing" role="status">There is no page at this address. Here is the front page instead.</p>' : ''}
${sections.join('\n')}
${archive()}
</main>
${footer(newest.page?.meta.credit)}`
    });
  }

  function facts(release) {
    const rows = [
      ['Version', release.version],
      release.codename && ['Codename', release.codename],
      ['Released', shortDate(release.date) || 'In development'],
      ['Changes', release.titles.length]
    ].filter(Boolean);
    return `<dl class="rail facts">${rows.map(([name, value]) => `<div><dt>${name}</dt><dd>${escapeHtml(value)}</dd></div>`).join('')}</dl>`;
  }

  function everyChange(release, markdown) {
    const groups = release.groups.map(g => `<details><summary><span>${escapeHtml(g.name)}</span><small>${g.titles.length}</small></summary>${markdown.render(g.text)}</details>`);
    return { id: 'every-change', title: 'Every change', html: `<p>${release.titles.length} changes in ${release.version}.</p>${groups.join('')}` };
  }

  function neighbours(release) {
    const at = releases.indexOf(release);
    const link = (label, other) => (other ? `<a href="${pathOf(other)}"><small>${label}</small>${nameOf(other)}</a>` : '<span></span>');
    return `<nav class="near" aria-label="Other releases">${link('Older', releases[at + 1])}${link('Newer', releases[at - 1])}</nav>`;
  }

  function releasePage(release) {
    const owner = `release/${release.line}/page.md`;
    const markdown = createMarkdown(imageFinder(release.folder, pathOf(release), owner));
    const sections = release.page
      ? [...markdown.sections(release.page.body), everyChange(release, markdown)]
      : release.groups.map(g => ({ id: idOf(g.name), title: g.name, count: g.titles.length, html: markdown.render(g.text) }));
    if (release.page && sections.length < 2) throw new Error(`${owner} has no "## " headings, so it would be an empty page.`);

    const contents = sections.map(s => `<li><a href="#${s.id}">${escapeHtml(s.title)}</a></li>`).join('');
    const showsHero = release.page && release.photo;
    const top = showsHero ? hero(photoOf(release), '', `<p class="status">${longDate(release.date) || 'Next release'}</p>
<h1>${BRAND} ${release.line} <span>${escapeHtml(release.codename)}</span></h1>
<ol class="contents">${contents}</ol>`) : '';
    const title = showsHero ? '' : `<header class="title"><p>${KINDS[release.kind]}</p><h1>${nameOf(release)}</h1>${markdown.render([release.notes, release.intro].filter(Boolean).join('\n\n'))}</header>`;
    const updates = release.kind === 'major' ? releases.filter(r => r.line === release.line && r !== release) : [];

    return page({
      title: `${nameOf(release)} ${release.kind === 'major' ? release.codename : ''}`.trim(),
      description: release.summary, path: `${release.slug}/`, image: release.photo && photoOf(release).small,
      content: `${top}
${bar('')}
<main class="body">
<nav class="rail" aria-label="Contents">${sections.map((s, i) => `<a href="#${s.id}"><span>${numberOf(i)}</span>${escapeHtml(s.title)}${s.count ? `<small>${s.count}</small>` : ''}</a>`).join('')}</nav>
${facts(release)}
<article>
${title}
${sections.map((s, i) => `<section id="${s.id}" data-section="${numberOf(i)}" data-title="${escapeHtml(s.title)}">${release.page && !i ? `<p class="lede">${escapeHtml(release.summary)}</p>` : `<h2>${escapeHtml(s.title)}</h2>`}${s.html}</section>`).join('\n')}
${updates.length ? `<section class="updates"><h2>Updates</h2><div class="rows">${updates.map(row).join('\n')}</div></section>` : ''}
${neighbours(release)}
</article>
</main>
${footer(release.page?.meta.credit)}`
    });
  }

  function page({ title, description, path, image, content }) {
    const picture = new URL(image ? image.slice(base.length) : 'images/preview.webp', address).href;
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="${POLICY}" />
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}" />
<link rel="canonical" href="${address}${path}" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="${BRAND}" />
<meta property="og:title" content="${escapeHtml(title)}" />
<meta property="og:description" content="${escapeHtml(description)}" />
<meta property="og:url" content="${address}${path}" />
<meta property="og:image" content="${picture}" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="color-scheme" content="dark light" />
<link rel="icon" href="${assets}mark-light.svg" type="image/svg+xml" media="(prefers-color-scheme: light)" />
<link rel="icon" href="${assets}mark-dark.svg" type="image/svg+xml" media="(prefers-color-scheme: dark)" />
<script src="${assets}theme.js"></script>
<style>@media (prefers-reduced-motion: no-preference) { @view-transition { navigation: auto; } }</style>
<link rel="stylesheet" href="${assets}site.css" />
<script type="module" src="${assets}main.js"></script>
</head>
<body>
${content}
</body>
</html>`;
  }

  return { homePage, releasePage };
}