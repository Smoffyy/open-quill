import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { authMiddleware } from '../auth.js';
import { requirePermission, requireAnyPermission, DENIED } from '../lib/authz/middleware.js';
import { can } from '../lib/authz/effective.js';
import { logAudit } from '../lib/audit/audit.js';
import { appConfig, configChanges } from '../lib/releases/appconfig.js';
import { staged, liveVersion } from '../lib/releases/releases.js';
import { draftGet, draftSet } from '../lib/releases/draft.js';
import { egressLog, clearEgressLog } from '../lib/net/egress.js';
import { releaseInfo } from '../lib/core/release.js';
import { INSTALL } from '../lib/core/appversion.js';
import { sanitizeDocsConfig } from '../lib/catalog/modeldocs.js';

const APP_FONTS = new Set(['literata', 'newsreader', 'sans']);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DOCS = { __proto__: null, credits: 'CREDITS.md', changelog: 'CHANGELOG.md', license: 'LICENSE', privacy: 'docs/privacy-security.md' };

const ADMIN_DOCS = new Set(['changelog']);

const FIELD_PERMISSIONS = {
  __proto__: null,
  appName: 'admin.interface', disclaimer: 'admin.interface', supportContact: 'admin.interface', greetings: 'admin.interface',
  quickPrompts: 'admin.interface', modelDocs: 'admin.interface', modelDocsConfig: 'admin.interface', appIcon: 'admin.interface',
  appFont: 'admin.interface', seasonalEffects: 'admin.interface', seasonalHidden: 'admin.interface', localOnly: 'admin.policy', egressLocalOnly: 'admin.policy', egressAllowWebSearch: 'admin.policy',
  egressAllowlist: 'admin.policy'
};

const text = (v, cap) => String(v ?? '').slice(0, cap);

export default function registerMiscRoutes(app) {
  app.get('/api/app-config', authMiddleware, (req, res) => res.json({ ...appConfig(can(req.user, 'admin.panel')), configVersion: liveVersion() }));

  app.patch('/api/admin/app-config', authMiddleware, requireAnyPermission('admin.interface', 'admin.policy'), (req, res) => {
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    if (Object.keys(b).some(k => FIELD_PERMISSIONS[k] && !can(req.user, FIELD_PERMISSIONS[k]))) return res.status(403).json({ error: DENIED });
    const keys = [];
    const was = appConfig(true);
    const put = (key, value) => {
      if (draftGet(key, null) === value) return false;
      draftSet(key, value);
      keys.push('setting:' + key);
      return true;
    };
    if ('appName' in b) put('app_name', text(b.appName, 120).trim() || 'open-quill');
    if ('disclaimer' in b) put('disclaimer', text(b.disclaimer, 500));
    if ('supportContact' in b) put('support_contact', text(b.supportContact, 200).trim());
    if ('greetings' in b) {
      const list = (Array.isArray(b.greetings) ? b.greetings : []).map(g => text(g, 200).trim()).filter(Boolean).slice(0, 40);
      put('greetings', JSON.stringify(list.length ? list : ['How can I help you?']));
    }
    if ('quickPrompts' in b) {
      const QP_ICONS = ['none', 'bulb', 'pencil', 'code', 'coffee', 'learn', 'sparkles', 'search', 'chat', 'file', 'star'];
      const list = (Array.isArray(b.quickPrompts) ? b.quickPrompts : [])
        .map(q => ({ label: text(q?.label, 40).trim(), icon: QP_ICONS.includes(text(q?.icon, 20).trim()) ? text(q.icon, 20).trim() : 'none', prompt: text(q?.prompt, 4000).trim() }))
        .filter(q => q.label && q.prompt).slice(0, 8);
      put('quick_prompts', JSON.stringify(list));
    }
    if ('seasonalEffects' in b) put('seasonal_effects', b.seasonalEffects ? '1' : '0');
    if ('seasonalHidden' in b) {
      const list = (Array.isArray(b.seasonalHidden) ? b.seasonalHidden : []).filter(id => typeof id === 'string' && /^[a-z]{1,20}$/.test(id));
      put('seasonal_hidden', JSON.stringify([...new Set(list)].slice(0, 20)));
    }
    if ('localOnly' in b && put('local_only', b.localOnly ? '1' : '0')) {
      logAudit(req, 'security.localOnly', { meta: { enabled: !!b.localOnly } });
    }
    if ('egressLocalOnly' in b && put('egress_local_only', b.egressLocalOnly ? '1' : '0')) {
      logAudit(req, 'security.egress', { meta: { localOnly: !!b.egressLocalOnly } });
    }
    if ('egressAllowWebSearch' in b && put('egress_allow_websearch', b.egressAllowWebSearch ? '1' : '0')) {
      logAudit(req, 'security.egressWebSearch', { meta: { allowed: !!b.egressAllowWebSearch } });
    }
    if ('egressAllowlist' in b) {
      const list = (Array.isArray(b.egressAllowlist) ? b.egressAllowlist : [])
        .map(h => String(h).trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0])
        .filter(h => h && /^[a-z0-9.*_-]+$/.test(h))
        .slice(0, 100);
      if (put('egress_allowlist', JSON.stringify([...new Set(list)]))) {
        logAudit(req, 'security.egressAllowlist', { meta: { count: list.length } });
      }
    }
    if ('modelDocs' in b && put('model_docs_enabled', b.modelDocs ? '1' : '0')) {
      logAudit(req, 'branding.modelDocs', { meta: { on: !!b.modelDocs } });
    }
    if (b.modelDocsConfig && typeof b.modelDocsConfig === 'object' && put('model_docs_config', JSON.stringify(sanitizeDocsConfig(b.modelDocsConfig)))) {
      logAudit(req, 'branding.modelDocsConfig', {});
    }
    if ('appIcon' in b) put('app_icon', text(b.appIcon, 1024));
    if ('appFont' in b) put('app_font', APP_FONTS.has(b.appFont) ? b.appFont : 'literata');
    if (keys.length) {
      staged(req, 'config', { keys, values: configChanges(was) });
    }
    res.json({ ok: true });
  });

  app.get('/api/admin/egress-log', authMiddleware, requirePermission('admin.policy'), (req, res) => res.json(egressLog()));
  app.delete('/api/admin/egress-log', authMiddleware, requirePermission('admin.policy'), (req, res) => { clearEgressLog(); res.json({ ok: true }); });

  app.get('/api/release', authMiddleware, requirePermission('admin.panel'), (req, res) => res.json({ ...releaseInfo(), install: `${INSTALL}, ${process.platform} ${process.arch}` }));

  app.get('/api/docs/:name', authMiddleware, async (req, res) => {
    const file = DOCS[req.params.name];
    if (!file || (ADMIN_DOCS.has(req.params.name) && !can(req.user, 'admin.panel'))) return res.status(404).json({ error: 'not found' });
    let content;
    try { content = await fs.promises.readFile(path.join(__dirname, '..', '..', file), 'utf8'); }
    catch { content = `# ${req.params.name}\n\n_Create \`${file}\` in the project root to populate this._`; }
    res.json({ content });
  });
}