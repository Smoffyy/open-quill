import { firstFamily } from './visual.js';

const SHADES = {
  gray: ['#efefef', '#444444', '#5e5e5e', '#b3b3b3', '#444444', '#d1d1d1'],
  blue: ['#e6f1fb', '#0c447c', '#185fa5', '#85b7eb', '#0c447c', '#b5d4f4'],
  teal: ['#e1f5ee', '#085041', '#0f6e56', '#5dcaa5', '#085041', '#9fe1cb'],
  green: ['#eaf3de', '#27500a', '#3b6d11', '#97c459', '#27500a', '#c0dd97'],
  amber: ['#faeeda', '#633806', '#854f0b', '#ef9f27', '#633806', '#fac775'],
  coral: ['#faece7', '#712b13', '#993c1d', '#f0997b', '#712b13', '#f5c4b3'],
  red: ['#fcebeb', '#791f1f', '#a32d2d', '#f09595', '#791f1f', '#f7c1c1'],
  purple: ['#eeedfe', '#3c3489', '#534ab7', '#afa9ec', '#3c3489', '#cecbf6'],
  pink: ['#fbeaf0', '#72243e', '#993556', '#ed93b1', '#72243e', '#f4c0d1']
};

const shadeCss = Object.entries(SHADES).map(([name, [fillL, fillD, lineL, lineD, textL, textD]]) => {
  const fill = `fill:light-dark(${fillL},${fillD});stroke:light-dark(${lineL},${lineD})`;
  return `g.c-${name}>:is(rect,ellipse,circle,polygon),:is(rect,ellipse,circle,polygon).c-${name}{${fill}}`
    + `:where(g.c-${name})>:where(path:not([fill])),:where(path.c-${name}:not([fill])){${fill}}`
    + `.c-${name}>:is(.t,.th){fill:light-dark(${textL},${textD})}.c-${name}>.ts{fill:light-dark(${lineL},${lineD})}`;
}).join('');

const FRAME_CSS = `*{box-sizing:border-box;margin:0;padding:0}
:root{color-scheme:dark;--border-radius-xs:4px;--border-radius-sm:6px;--border-radius-md:8px;--border-radius-lg:10px;--border-radius-xl:12px;--border-radius-full:9999px;--font-text-xs-size:12px;--font-text-sm-size:14px;--font-text-md-size:15px;--font-text-lg-size:18.75px;
--color-background-info:light-dark(#d6e4f6,#253e5f);--color-background-danger:light-dark(#f7ecec,#602a28);--color-background-success:light-dark(#e9f1dc,#1b4614);--color-background-warning:light-dark(#f6eedf,#483a0f);
--color-text-info:light-dark(#3266ad,#80aadd);--color-text-danger:light-dark(#7f2c28,#ee8884);--color-text-success:light-dark(#265b19,#7ab948);--color-text-warning:light-dark(#5a4815,#d1a041);
--color-border-info:#4682d5;--color-border-danger:light-dark(#a73d39,#cd5c58);--color-border-success:light-dark(#437426,#599130);--color-border-warning:light-dark(#805c1f,#a87829)}
html{scrollbar-width:none}
body{font-family:var(--font-sans);color:var(--color-text-primary);background:transparent;-webkit-font-smoothing:antialiased}
input,select,textarea,button{font-family:inherit}
h1,h2,h3,h4,h5,h6{color:var(--color-text-primary)}
.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0}
.t{font-size:14px;fill:var(--color-text-primary)}.ts{font-size:12px;fill:var(--color-text-secondary)}.th{font-size:14px;fill:var(--color-text-primary);font-weight:500}
.box{fill:var(--surface-1);stroke:var(--border-strong)}.arr{fill:none;stroke-width:1.5}.arr:where(:not([stroke^="#"])){stroke:var(--text-muted)}
.leader{stroke:var(--text-muted);stroke-width:.5;stroke-dasharray:4 3;fill:none}
@supports not (stroke:context-stroke){:where(marker) :where([stroke=context-stroke]){stroke:var(--text-muted)}}
.node{cursor:pointer}.node:hover rect,.node:hover .box{filter:brightness(.97)}.node:hover text{opacity:.8}
${shadeCss}
input:not([type=range]):not([type=checkbox]):not([type=radio]),select,textarea{width:100%;height:36px;padding:8px 12px;font-size:16px;background:var(--surface-2);color:var(--color-text-primary);border:1px solid var(--border);border-radius:6px;outline:none;transition:border-color .15s,box-shadow .15s}
textarea{height:auto;min-height:80px;resize:vertical}select{cursor:pointer;padding-block:0}
input:not([type=range]):not([type=checkbox]):not([type=radio]):hover,select:hover,textarea:hover{border-color:var(--border-strong)}
input:not([type=range]):not([type=checkbox]):not([type=radio]):focus,select:focus,textarea:focus{border-color:var(--accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 18%,transparent)}
input[type=range]{-webkit-appearance:none;appearance:none;width:100%;height:4px;background:light-dark(rgba(0,0,0,.08),rgba(255,255,255,.1));border-radius:2px;outline:none}
input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:18px;height:18px;border-radius:50%;background:var(--surface-2);border:1px solid var(--border-strong);cursor:pointer;transition:border-color .15s,transform .15s}
input[type=range]:hover::-webkit-slider-thumb{transform:scale(1.1)}
input[type=range]::-moz-range-thumb{width:18px;height:18px;border-radius:50%;background:var(--surface-2);border:1px solid var(--border-strong);cursor:pointer}
input[type=range]:focus-visible::-webkit-slider-thumb{outline:2px solid var(--accent);outline-offset:2px}
button{padding:8px 16px;font-size:14px;background:transparent;color:var(--color-text-primary);border:.7px solid var(--border-strong);border-radius:8px;cursor:pointer;transition:background .15s,transform .1s}
@media (hover:hover){button:enabled:hover{background:light-dark(rgba(0,0,0,.05),rgba(255,255,255,.075))}}
button:active{background:var(--border);transform:scale(.98)}
#vis-container{width:100%;position:relative;display:flow-root;overflow:auto hidden;scrollbar-width:none;color:var(--color-text-primary)}
#vis-container>svg{display:block;margin-inline:auto;max-width:100%;height:auto;overflow:visible}
@keyframes svgFadeInScale{from{opacity:0;scale:.95}to{opacity:1;scale:1}}
#vis-container.streaming :where(svg,circle,rect,path,polygon,polyline,line,ellipse,g,text):not([transform]):not([opacity]){transition:fill .2s ease-out,stroke .2s ease-out,opacity .2s ease-out;animation:svgFadeInScale .25s ease-out;transform-origin:center}
#vis-container.scripts-loading{pointer-events:none;opacity:.7}
#vis-container.scripts-loading::after{content:"";position:absolute;inset:0;z-index:10000;overflow:hidden}
#vis-container.scripts-loading::before{content:"";position:absolute;top:-50%;left:0;width:60%;height:200%;z-index:10001;background:linear-gradient(90deg,transparent 0%,light-dark(rgba(0,0,0,.06),rgba(255,255,255,.08)) 50%,transparent 100%);animation:scriptsShimmer 2s ease-in-out infinite}
@keyframes scriptsShimmer{0%{transform:translateX(-100%) rotate(25deg)}100%{transform:translateX(200%) rotate(25deg)}}
@media (prefers-reduced-motion:reduce){#vis-container.streaming *{animation:none!important;transition:none!important}#vis-container.scripts-loading::before{content:none}}`;

const MARKER = '<svg style="position:absolute;width:0;height:0" aria-hidden="true"><defs><marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M2 1L8 5L2 9" fill="none" stroke="context-stroke" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></marker></defs></svg>';

function frameMain() {
  const root = document.getElementById('vis-container');
  const doc = document.documentElement;
  const fonts = document.getElementById('vis-fonts');
  const send = (message) => parent.postMessage(message, '*');
  let finished = false;

  function syncAttributes(el, next) {
    for (const a of Array.from(el.attributes)) if (!next.hasAttribute(a.name)) el.removeAttribute(a.name);
    for (const a of Array.from(next.attributes)) {
      if (el.getAttribute(a.name) !== a.value) el.setAttributeNS(a.namespaceURI, a.name, a.value);
    }
  }

  function morph(el, next) {
    const want = next.childNodes;
    for (let i = 0; i < want.length; i++) {
      const node = want[i];
      const have = el.childNodes[i];
      if (!have) el.appendChild(node.cloneNode(true));
      else if (have.nodeType !== node.nodeType || have.nodeName !== node.nodeName) el.replaceChild(node.cloneNode(true), have);
      else if (node.nodeType === 1) { syncAttributes(have, node); morph(have, node); }
      else if (have.nodeValue !== node.nodeValue) have.nodeValue = node.nodeValue;
    }
    while (el.childNodes.length > want.length) el.removeChild(el.lastChild);
  }

  function execute(code, type) {
    const el = document.createElement('script');
    if (type) el.type = type;
    el.textContent = code;
    document.body.appendChild(el);
  }

  let chartColors = null;

  function swap(target, key, from, to) {
    if (target && (target[key] === undefined || target[key] === from)) target[key] = to;
  }

  function themeChart() {
    const chart = window.Chart;
    if (!chart || !chart.defaults) return;
    const css = getComputedStyle(doc);
    const next = { text: css.getPropertyValue('--color-text-secondary').trim(), line: css.getPropertyValue('--border').trim() };
    const prev = chartColors || { text: chart.defaults.color, line: chart.defaults.borderColor };
    chart.defaults.color = next.text;
    chart.defaults.borderColor = next.line;
    chart.defaults.font.family = css.getPropertyValue('--font-sans').trim();
    for (const instance of Object.values(chart.instances || {})) {
      const options = instance.config.options || {};
      for (const scale of Object.values(options.scales || {})) {
        swap(scale.ticks, 'color', prev.text, next.text);
        swap(scale.title, 'color', prev.text, next.text);
        swap(scale.grid, 'color', prev.line, next.line);
        swap(scale.border, 'color', prev.line, next.line);
      }
      swap(options.plugins && options.plugins.legend && options.plugins.legend.labels, 'color', prev.text, next.text);
      swap(options.plugins && options.plugins.title, 'color', prev.text, next.text);
      instance.update('none');
    }
    chartColors = next;
  }

  function resolveVars(value) {
    if (typeof value === 'string') {
      if (!value.includes('var(--')) return value;
      const css = getComputedStyle(doc);
      return value.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^)]*))?\)/g, (m, name, fallback) => css.getPropertyValue(name).trim() || (fallback || '').trim());
    }
    if (Array.isArray(value)) return value.map(resolveVars);
    if (value && Object.getPrototypeOf(value) === Object.prototype) {
      for (const key of Object.keys(value)) value[key] = resolveVars(value[key]);
    }
    return value;
  }

  function soften(color) {
    const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color);
    if (hex) {
      const h = hex[1].length === 3 ? hex[1].split('').map(c => c + c).join('') : hex[1];
      return 'rgba(' + parseInt(h.slice(0, 2), 16) + ', ' + parseInt(h.slice(2, 4), 16) + ', ' + parseInt(h.slice(4, 6), 16) + ', 0.16)';
    }
    const rgb = /^rgb\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*\)$/i.exec(color);
    return rgb ? 'rgba(' + rgb[1] + ', ' + rgb[2] + ', ' + rgb[3] + ', 0.16)' : color;
  }

  function tidyChart(config) {
    const sets = (config && config.data && config.data.datasets) || [];
    for (const set of sets) {
      const kind = set.type || config.type;
      if (kind !== 'line' && kind !== 'radar') continue;
      if (typeof set.borderColor === 'string' && set.pointBackgroundColor === undefined) set.pointBackgroundColor = set.borderColor;
      if (set.fill && typeof set.backgroundColor === 'string') set.backgroundColor = soften(set.backgroundColor);
    }
    const options = (config && config.options) || {};
    for (const scale of Object.values(options.scales || {})) {
      for (const part of ['grid', 'ticks', 'border', 'title']) if (scale && scale[part]) delete scale[part].color;
    }
    const plugins = options.plugins || {};
    if (plugins.legend && plugins.legend.labels) delete plugins.legend.labels.color;
    if (plugins.title) delete plugins.title.color;
    return config;
  }

  function loadChart(source) {
    if (window.Chart) return;
    execute(source);
    const Base = window.Chart;
    const defaults = Base.defaults;
    defaults.plugins.filler.drawTime = 'beforeDatasetsDraw';
    defaults.elements.point.radius = 3;
    defaults.elements.point.hoverRadius = 5;
    defaults.interaction.mode = 'index';
    defaults.interaction.intersect = false;
    class Chart extends Base {
      constructor(item, config) { super(item, tidyChart(resolveVars(config))); }
    }
    const register = Base.register.bind(Base);
    Base.register = (...items) => {
      const configs = items.filter(item => item && typeof item === 'object' && item.type && item.data);
      for (const config of configs) {
        const canvases = Array.from(document.querySelectorAll('canvas'));
        const canvas = canvases.find(c => c.id && c.id === config.id) || canvases.find(c => !Base.getChart(c));
        if (canvas) new Chart(canvas, config);
      }
      const rest = items.filter(item => !configs.includes(item));
      if (rest.length) register(...rest);
    };
    window.Chart = Chart;
    themeChart();
  }

  function runScripts(html, libs) {
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    const scripts = Array.from(tpl.content.querySelectorAll('script'));
    if (libs.chart) loadChart(libs.chart);
    for (const s of scripts) if (!s.getAttribute('src')) execute(s.textContent, s.type);
    document.dispatchEvent(new Event('DOMContentLoaded', { bubbles: true }));
    window.dispatchEvent(new Event('load'));
  }

  function fitDrawings() {
    for (const svg of Array.from(root.querySelectorAll('svg[viewBox]'))) {
      if (svg.parentElement && svg.parentElement.closest('svg')) continue;
      const box = svg.viewBox.baseVal;
      let drawn;
      try { drawn = svg.getBBox(); } catch { continue; }
      if (!box || !box.width || !drawn.width) continue;
      const left = Math.min(box.x, drawn.x - 4);
      const top = Math.min(box.y, drawn.y - 4);
      const right = Math.max(box.x + box.width, drawn.x + drawn.width + 4);
      const bottom = Math.max(box.y + box.height, drawn.y + drawn.height + 4);
      if (left < box.x || top < box.y || right > box.x + box.width || bottom > box.y + box.height) {
        svg.setAttribute('viewBox', [left, top, right - left, bottom - top].map(n => Math.round(n * 100) / 100).join(' '));
      }
    }
  }

  addEventListener('message', (e) => {
    if (e.source !== parent) return;
    const d = e.data || {};
    if (d.type === 'theme') {
      for (const [name, value] of Object.entries(d.vars || {})) doc.style.setProperty(name, value);
      doc.style.colorScheme = d.scheme;
      if (d.fonts != null && fonts.textContent !== d.fonts) fonts.textContent = d.fonts;
      themeChart();
      return;
    }
    if (d.type !== 'render' || finished) return;
    if (d.animate) root.classList.add('streaming');
    const tpl = document.createElement('template');
    tpl.innerHTML = d.body;
    morph(root, tpl.content);
    root.classList.toggle('scripts-loading', !!d.loading);
    if (!d.done) return;
    finished = true;
    if (d.animate) setTimeout(() => root.classList.remove('streaming'), 250);
    runScripts(d.html, d.libs || {});
    setTimeout(() => requestAnimationFrame(fitDrawings), d.animate ? 270 : 0);
  });

  new ResizeObserver(() => send({ type: 'size', height: Math.ceil(root.getBoundingClientRect().height) })).observe(root);
}

export const VISUAL_DOC = '<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>' + FRAME_CSS + '</style><style id="vis-fonts"></style></head><body>'
  + MARKER + '<div id="vis-container"></div><script>(' + frameMain.toString() + ')()</script></body></html>';

let chartSource = null;
let chartLoading = null;

export function chartReady() {
  return chartSource;
}

export function loadChart() {
  if (!chartLoading) {
    chartLoading = import('../../node_modules/chart.js/dist/chart.umd.min.js?raw')
      .then(m => { chartSource = m.default.replace(/\/\/# sourceMappingURL=\S+\s*$/, ''); return chartSource; });
  }
  return chartLoading;
}

const fontCache = new Map();

function dataUrl(url) {
  return fetch(url).then(r => r.blob()).then(blob => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  }));
}

function faceRules(family) {
  const out = [];
  for (const sheet of Array.from(document.styleSheets)) {
    let rules;
    try { rules = sheet.cssRules; } catch { continue; }
    for (const rule of Array.from(rules || [])) {
      if (rule instanceof CSSFontFaceRule && firstFamily(rule.style.getPropertyValue('font-family')) === family) out.push(rule);
    }
  }
  return out;
}

async function embedRule(rule) {
  const css = rule.cssText;
  const urls = [...css.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)].map(m => m[1]);
  let text = css;
  for (const url of urls) {
    const inline = await dataUrl(new URL(url, location.href).href);
    text = text.split(url).join(inline);
  }
  return text;
}

export function fontFaces(stack) {
  const family = firstFamily(stack);
  if (!family) return Promise.resolve('');
  if (!fontCache.has(family)) {
    fontCache.set(family, Promise.all(faceRules(family).map(embedRule)).then(list => list.join('\n')).catch(() => ''));
  }
  return fontCache.get(family);
}