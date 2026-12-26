import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { buildSite } from './build.js';
import { CHANGELOG, RELEASES, SITE } from './lib/releases.js';

const PORT = Number(process.env.SITE_PORT) || 5174;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webp': 'image/webp',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.mp4': 'video/mp4', '.webm': 'video/webm'
};
const RELOAD = '<script src="/reload.js"></script>\n</body>';
const RELOAD_SCRIPT = `let seen = null;
setInterval(async () => {
  const edition = await fetch('/changes').then(r => r.text()).catch(() => seen);
  if (seen !== null && edition !== seen) location.reload();
  seen = edition;
}, 800);`;

const out = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-site-'));
let edition = 0;
let timer = null;

function rebuild() {
  try {
    buildSite({ out, base: '/' });
    edition = Date.now();
  } catch (e) {
    console.error(`site: ${e.message}`);
  }
}

function serve(req, res) {
  const { pathname } = new URL(req.url, 'http://localhost');
  if (pathname === '/changes') {
    res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
    res.end(String(edition));
    return;
  }
  if (pathname === '/reload.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript' });
    res.end(RELOAD_SCRIPT);
    return;
  }
  let file = path.join(out, decodeURIComponent(pathname));
  if (!file.startsWith(out)) file = out;
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  const found = fs.existsSync(file);
  if (!found) file = path.join(out, '404.html');
  const type = TYPES[path.extname(file)] || 'application/octet-stream';
  const body = fs.readFileSync(file);
  res.writeHead(found ? 200 : 404, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(path.extname(file) === '.html' ? body.toString().replace('</body>', () => RELOAD) : body);
}

rebuild();
for (const target of [CHANGELOG, RELEASES, path.join(SITE, 'home.md'), path.join(SITE, 'images'), path.join(SITE, 'assets')]) {
  fs.watch(target, { recursive: true }, () => {
    clearTimeout(timer);
    timer = setTimeout(rebuild, 120);
  });
}
process.on('exit', () => fs.rmSync(out, { recursive: true, force: true }));
process.on('SIGINT', () => process.exit());
process.on('SIGTERM', () => process.exit());
http.createServer(serve).listen(PORT, '127.0.0.1', () => console.log(`site: http://localhost:${PORT}, reloading as you edit.`));