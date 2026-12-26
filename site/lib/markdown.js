import { Lexer, Parser, Renderer, getDefaults } from 'marked';

export const REPO = 'https://github.com/Smoffyy/open-quill';

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
export const escapeHtml = (text) => String(text).replace(/[&<>"]/g, c => ENTITIES[c]);
export const idOf = (title) => title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');

const plainText = (tokens) => tokens.map(t => (t.tokens ? plainText(t.tokens) : t.text ?? '')).join('');

function linkTo(href) {
  if (href.startsWith('#')) return { href, away: false };
  return { href: /^[a-z][a-z\d+.-]*:/i.test(href) ? href : `${REPO}/blob/main/${href}`, away: true };
}

function picture({ url, width, height }, alt, theme) {
  const size = width ? ` width="${width}" height="${height}"` : '';
  return `<img src="${escapeHtml(url)}" alt="${escapeHtml(alt)}"${size}${theme ? ` class="${theme}"` : ''} loading="lazy" />`;
}

class SiteRenderer extends Renderer {
  constructor(findImage) {
    super();
    this.findImage = findImage;
  }

  html({ text }) {
    return escapeHtml(text);
  }

  link({ href, tokens }) {
    const target = linkTo(href);
    return `<a href="${escapeHtml(target.href)}"${target.away ? ' target="_blank" rel="noopener noreferrer"' : ''}>${this.parser.parseInline(tokens)}</a>`;
  }

  heading({ tokens, depth }) {
    return `<h${depth} id="${idOf(plainText(tokens))}">${this.parser.parseInline(tokens)}</h${depth}>\n`;
  }

  paragraph(token) {
    const [only, second] = token.tokens;
    return only?.type === 'image' && !second ? this.image(only) : super.paragraph(token);
  }

  image({ href, title, text }) {
    const found = this.findImage(href);
    const media = found.video
      ? `<video src="${escapeHtml(found.url)}" aria-label="${escapeHtml(text)}" controls muted playsinline></video>`
      : found.dark ? picture(found, text, 'day') + picture(found.dark, text, 'night') : picture(found, text);
    return `<figure>${media}${title ? `<figcaption>${escapeHtml(title)}</figcaption>` : ''}</figure>\n`;
  }

  code({ text, lang = '' }) {
    const label = lang.split(' ').slice(1).join(' ');
    return `<div class="code"><div class="code-head"><span>${escapeHtml(label)}</span><button type="button" class="copy" hidden>Copy</button></div><pre><code>${escapeHtml(text)}</code></pre></div>\n`;
  }

  table(token) {
    return `<div class="table">${super.table(token)}</div>\n`;
  }
}

export function createMarkdown(findImage) {
  const options = { ...getDefaults(), renderer: new SiteRenderer(findImage) };
  const show = (tokens) => Parser.parse(tokens, options);
  const render = (text) => show(Lexer.lex(text));

  function split(tokens, depth) {
    const parts = [{ title: '', tokens: [] }];
    for (const token of tokens) {
      if (token.type === 'heading' && token.depth === depth) parts.push({ title: plainText(token.tokens), tokens: [] });
      else parts.at(-1).tokens.push(token);
    }
    return parts;
  }

  function sections(text) {
    const [, ...found] = split(Lexer.lex(text), 2);
    return found.map(({ title, tokens }) => {
      const [lead, ...items] = split(tokens, 3);
      return {
        id: idOf(title),
        title,
        html: show(tokens),
        lead: show(lead.tokens),
        items: items.map(item => ({ title: item.title, html: show(item.tokens) }))
      };
    });
  }

  return { render, sections };
}