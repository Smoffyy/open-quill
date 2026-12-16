// URL to view, as a pure function. Deciding which screen a path means used to be
// tangled up with the setState calls that opened it, so the rules could only be
// checked by clicking. They are separated here: parseRoute answers "what does
// this path mean", App does the opening.

// Admin-only views are resolved against the viewer, because a member landing on
// /admin must be sent home rather than shown a screen that fails to load.
const ADMIN_ONLY = new Set(['admin', 'playground']);

export const SETTINGS_TABS = ['general', 'interface', 'security', 'keybinds', 'memory', 'usage', 'skills', 'mcp', 'version'];
export const HOME_PATH = '/new';
export const CODE_HOME_PATH = '/code/new';
export const DOC_PAGES = ['credits', 'license', 'privacy', 'changelog'];

export function parseRoute(pathname, opts = {}) {
  const p = String(pathname || '/');

  const named = (
    /^\/admin(\/|$)/.test(p) ? 'admin' :
    /^\/playground(\/|$)/.test(p) ? 'playground' :
    /^\/docs(\/|$)/.test(p) ? 'docs' :
    /^\/chats\/?$/.test(p) ? 'chats' :
    /^\/sessions\/?$/.test(p) ? 'sessions' :
    /^\/artifacts\/?$/.test(p) ? 'artifacts' :
    /^\/scheduled\/?$/.test(p) ? 'scheduled' :
    null
  );
  if (named) {
    if (ADMIN_ONLY.has(named) && !opts[named]) return { view: 'home', replace: '/' };
    const [, , section, id] = named === 'admin' ? p.split('/') : [];
    if (!section) return { view: named };
    return id ? { view: named, section: decodeStrict(section), id: decodeStrict(id) } : { view: named, section: decodeStrict(section) };
  }

  const settings = p.match(/^\/settings(?:\/([^/]+))?\/?$/);
  if (settings) {
    const tab = settings[1] ? decodeStrict(settings[1]) : 'general';
    return SETTINGS_TABS.includes(tab) ? { view: 'home', replace: HOME_PATH + hashForSettings(tab) } : { view: 'notfound' };
  }

  const doc = p.match(/^\/([^/]+)\/?$/);
  if (doc && DOC_PAGES.includes(doc[1])) return { view: 'home', replace: HOME_PATH + hashForDoc(doc[1]) };

  const project = p.match(/^\/project\/(.+)$/);
  if (project) return { view: 'project', id: decodeStrict(project[1]) };
  if (/^\/projects(\/|$)/.test(p)) return { view: 'projects', id: null };

  const chat = p.match(/^\/chat\/(.+)$/);
  if (chat) return { view: 'chat', id: decodeStrict(chat[1]) };

  if (/^\/code(\/new)?\/?$/.test(p)) return { view: 'code', id: null };
  const session = p.match(/^\/code\/(.+)$/);
  if (session) return { view: 'code', id: decodeStrict(session[1]) };

  if (p === '/' || p === '' || /^\/new\/?$/.test(p)) return { view: 'home' };
  return { view: 'notfound' };
}

// A hand-edited URL can carry a stray percent, and decodeURIComponent throws on
// it. The raw segment is a better answer than a crash.
function decodeStrict(s) {
  try { return decodeURIComponent(s); } catch { return s; }
}

// The paths a view is allowed to sit on. Leaving one of these screens returns to
// "/" only when the URL still points at the screen being closed. Otherwise the
// user has already navigated somewhere else and rewriting it would undo that.
const OWNS = {
  admin: /^\/admin(\/|$)/,
  playground: /^\/playground(\/|$)/,
  docs: /^\/docs(\/|$)/,
  chats: /^\/chats\/?$/,
  sessions: /^\/sessions\/?$/,
  artifacts: /^\/artifacts\/?$/,
  scheduled: /^\/scheduled\/?$/,
  projects: /^\/projects?(\/|$)|^\/project\//
};

export function shouldResetPath(view, pathname) {
  const re = OWNS[view];
  return !!re && re.test(String(pathname || ''));
}

export const LIBRARY_PAGES = ['chats', 'sessions', 'artifacts', 'scheduled'];

export const isCodeView = (view) => view === 'code' || view === 'sessions';

export function pathForChat(id) { return '/chat/' + id; }
export function pathForCode(id) { return id ? '/code/' + id : CODE_HOME_PATH; }
export function homePath(code) { return code ? CODE_HOME_PATH : HOME_PATH; }
export function pathForLibrary(page) { return LIBRARY_PAGES.includes(page) ? '/' + page : '/'; }
export function pathForProject(id) { return id ? '/project/' + id : '/projects'; }
export function pathForAdmin(section, id) { return section ? '/admin/' + section + (id ? '/' + encodeURIComponent(id) : '') : '/admin'; }

export function hashForSettings(tab) { return '#settings/' + (tab || 'general'); }
export function hashForDoc(name) { return DOC_PAGES.includes(name) ? '#' + name : ''; }

export function parseOverlay(hash) {
  const h = String(hash || '').replace(/^#/, '');
  const settings = h.match(/^settings(?:\/([^/]+))?$/);
  if (settings) {
    const tab = settings[1] ? decodeStrict(settings[1]) : 'general';
    return SETTINGS_TABS.includes(tab) ? { settings: tab } : null;
  }
  return DOC_PAGES.includes(h) ? { doc: h } : null;
}

export function hashForOverlay({ settings, doc }) {
  return settings ? hashForSettings(settings) : doc ? hashForDoc(doc) : '';
}