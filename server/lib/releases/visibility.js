import { can } from '../authz/effective.js';
import { SETTING_FIELDS, adminSettings, permissionForSetting } from './settingfields.js';
import { CONFIG_FIELDS, appConfig } from './appconfig.js';

const MODELS = 'admin.models';
const INTERFACE = 'admin.interface';
const DERIVED = /(Saved|Hint|Moved)$/;

const sees = (user, permission) => can(user, 'admin.publish') || (!!permission && can(user, permission));

export function seesChange(user, key) {
  const [scope, id] = String(key).split(':');
  if (scope === 'model' || scope === 'models') return sees(user, MODELS);
  if (scope === 'theme' || scope === 'themes') return sees(user, INTERFACE);
  return sees(user, scope === 'setting' ? permissionForSetting(id) : null);
}

function seesField(user, name) {
  const spec = SETTING_FIELDS[name] || SETTING_FIELDS[name.replace(DERIVED, '')];
  return !spec || spec.bool || sees(user, spec.perm);
}

const only = (values, test) => Object.fromEntries(Object.entries(values).filter(([name]) => test(name)));

export const settingsFor = (user) => only(adminSettings(), name => seesField(user, name));

const seesConfig = (user, name) => CONFIG_FIELDS[name] !== 'admin.policy' || sees(user, 'admin.policy');

export const appConfigFor = (user) => only(appConfig(can(user, 'admin.panel')), name => seesConfig(user, name));

export function changesFor(user, state) {
  return {
    ...state,
    changes: state.changes.filter(c => seesChange(user, c.key)),
    models: sees(user, MODELS) ? state.models : { changed: [], live: {}, order: [] }
  };
}

export function releaseFor(user, release) {
  const changes = release.changes.filter(c => seesChange(user, c.key));
  return { ...release, changes, ...('count' in release ? { count: changes.length } : {}) };
}

export function draftFrameFor(user, frame) {
  const { rows, values, ...rest } = frame;
  if (rows && sees(user, MODELS)) rest.rows = rows;
  if (values) rest.values = only(values, name => (frame.scope === 'config' ? seesConfig(user, name) : seesField(user, name)));
  return rest;
}