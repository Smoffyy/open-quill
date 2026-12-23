import { LOCAL_HOST } from '../lib/core/localhost.js';
import { BRAND_ICON_FIELDS, LEGACY_MARK_SET, MODEL_WEAVE, remapBrandPath, retireLegacyMark } from '../lib/appearance/brand.js';

function remapModelIcons(db, remap) {
  for (const m of db.models.all()) {
    const patch = {};
    for (const f of BRAND_ICON_FIELDS) {
      const next = remap(m[f]);
      if (next !== m[f]) patch[f] = next;
    }
    if (Object.keys(patch).length) db.models.update(m.id, patch);
  }
}

const UPGRADES = [
  ['seeded', ({ setSetting, uid }) => {
    const base_url = `http://${LOCAL_HOST}:9931`;
    setSetting('api_base_url', base_url);
    setSetting('api_key', '');
    setSetting('providers', [{ id: uid(), name: 'llama.cpp', type: 'llamacpp', base_url, api_key: '' }]);
  }],
  ['brand_paths_v2', ({ db, getSetting, setSetting }) => {
    remapModelIcons(db, remapBrandPath);
    const icon = getSetting('app_icon', '');
    if (icon && remapBrandPath(icon) !== icon) setSetting('app_icon', remapBrandPath(icon));
  }],
  ['model_weave_v1', ({ db }) => {
    for (const m of db.models.all()) {
      if (m.static_icon === LEGACY_MARK_SET[0] && m.generating_icon === LEGACY_MARK_SET[1] && m.thinking_icon === LEGACY_MARK_SET[2]) {
        db.models.update(m.id, { static_icon: MODEL_WEAVE, generating_icon: MODEL_WEAVE, thinking_icon: MODEL_WEAVE });
      }
    }
  }],
  ['legacy_mark_v1', ({ db, getSetting, setSetting }) => {
    remapModelIcons(db, retireLegacyMark);
    if (LEGACY_MARK_SET.includes(getSetting('app_icon', ''))) setSetting('app_icon', '');
  }],
  ['signup_default_v1', ({ db, getSetting, setSetting }) => {
    if (db.users.count() > 0 && !getSetting('auth_signup_policy')) setSetting('auth_signup_policy', 'open');
  }]
];

export function runUpgrades(ctx) {
  for (const [flag, upgrade] of UPGRADES) {
    if (ctx.getSetting(flag)) continue;
    ctx.tx(() => {
      upgrade(ctx);
      ctx.setSetting(flag, '1');
    });
  }
}