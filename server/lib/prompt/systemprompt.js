import { db, getSetting, setSetting } from '../../db.js';
import { draftGet } from '../releases/draft.js';
import {
  BLOCKS, blockId, blockText, eligibleBlocks, addBlocks, setBlockBody, syncPrompt, syncModelPrompt, renderPrompt
} from '../shared/promptblocks.js';
import { artifactsText } from '../files/artifacts.js';
import { projectFilesText, projectFor } from '../projects/projecttools.js';
import { atLeast } from '../authz/acl.js';
import * as referenceFiles from '../files/referencefiles.js';
import * as workspaceSkills from '../skills/workspaceskills.js';
import * as userskills from '../skills/userskills.js';
import * as mcp from '../mcp/index.js';
import * as projectfiles from '../projects/projectfiles.js';
import { userMemoryOn, memoriesText } from '../members/memory.js';
import { todosOf, todoText } from '../../tools/todo.js';
import { consultTargets, consultTargetsText } from '../../tools/consult.js';
import { sandboxHostText, sandboxWorkspaceText, conversationTiming, pinnedFilesText } from './sections.js';
import { promptVars, summaryText } from '../context/convo.js';
import { buildTools } from '../../tools/index.js';
import { commandEnv } from '../../sandbox.js';
import { commandAccess } from '../authz/commands.js';
import { webSearchAvailable } from '../../tools/websearch.js';
import { codeToolState, codePrompt } from './codeprompt.js';
import { can } from '../authz/effective.js';

const MIGRATION_KEY = 'prompt_blocks_version';
const MIGRATION_VERSION = 2;
const ADDED_IN_V2 = [blockId('section', 'project_notes'), blockId('tool', 'project'), blockId('tool', 'artifacts')];
const RETIRED_IN_V2 = new Set([blockId('tool', 'sandbox')]);
const SECTION_IDS = BLOCKS.filter(b => b.kind === 'section' && b.name !== 'conversation_time').map(b => b.id);

export function promptFeatures(get = getSetting) {
  return {
    webSearch: get('web_search_enabled', '0') === '1',
    chatSearch: get('chat_search_enabled', '0') === '1',
    referenceFiles: get('membank_enabled', '0') === '1'
  };
}

export const draftFeatures = () => promptFeatures(draftGet);

export function syncedPrompt(cur, patch, features = draftFeatures()) {
  const next = { ...cur, ...patch };
  const text = syncModelPrompt(cur, next, features);
  return text === (next.system_prompt ?? '') ? null : text;
}

export function syncAllModels(before, after) {
  const changed = [];
  for (const m of db.models.all()) {
    const text = syncModelPrompt(m, m, before, after);
    if (text === (m.system_prompt ?? '')) continue;
    db.models.update(m.id, { system_prompt: text });
    changed.push(m.id);
  }
  return changed;
}

export function toolsFor(flags) {
  if (!flags.toolsOn) return [];
  const consultNames = flags.consultOn ? flags.consultWith.map(t => t.display_name || t.internal_name) : [];
  return buildTools({ ...flags, consultNames, hostEnv: flags.commandsOn ? commandEnv() : null, readOnly: flags.planMode });
}

export function toolState(chat, model, { sandboxOn = false, webSearchOn = false, canAsk = false, plan = false, ephemeral = false } = {}) {
  const row = chat?.id ? (db.chats.byId(chat.id) || chat) : chat;
  const userId = chat?.user_id || null;
  const user = userId ? db.users.byId(userId) : null;
  const searchOn = webSearchOn && can(user, 'tools.web_search');
  if (row?.mode === 'code') return codeToolState(row, { webSearchOn: searchOn, canAsk, plan, commandsOn: commandAccess(user) !== 'off' });
  const membankOn = can(user, 'tools.reference_files') && getSetting('membank_enabled', '0') === '1' && referenceFiles.count() > 0;
  const chatSearchOn = can(user, 'tools.chat_search') && !!model.chat_search_allowed && getSetting('chat_search_enabled', '0') === '1';
  const userSkills = userId ? userskills.enabledFor(userId).map(s => ({ name: s.name, description: s.description, content: s.body })) : [];
  const skillsOn = !!model.skills_allowed && (workspaceSkills.getEnabled().length + userSkills.length) > 0;
  const mcpScope = mcp.scopeFor(user, [...(Array.isArray(row?.mcp_off) ? row.mcp_off : []), ...(Array.isArray(model.mcp_servers_off) ? model.mcp_servers_off : [])]);
  const mcpSchemas = model.mcp_allowed ? mcp.toolSchemas(userId, mcpScope) : [];
  const mcpOn = mcpSchemas.length > 0;
  const endChatOn = !!model.end_chat_allowed;
  const memoryAllowed = !ephemeral && !!model.memory_allowed && can(user, 'tools.memory');
  const memoryOn = memoryAllowed && userMemoryOn(user);
  const calculatorOn = !!model.calculator_allowed;
  const todoOn = !!model.todo_allowed && !!chat?.id;
  const askUserOn = !!model.ask_user_allowed && !!chat?.id && canAsk;
  const consultWith = model.consult_allowed && can(user, 'tools.consult') ? consultTargets(model, user) : [];
  const consultOn = consultWith.length > 0;
  const project = userId ? projectFor(row) : null;
  const projectOn = !!project;
  const projectNotesOn = projectOn && atLeast(project.level, 'edit');
  const artifactsOn = !ephemeral && model.artifacts_allowed !== 0 && !!chat?.id;
  const visualsOn = !!model.visuals_allowed;
  const toolsOn = sandboxOn || searchOn || membankOn || chatSearchOn || skillsOn || mcpOn || endChatOn || memoryOn
    || calculatorOn || todoOn || askUserOn || consultOn || projectOn || artifactsOn;
  return {
    sandboxOn, webSearchOn: searchOn, membankOn, chatSearchOn, skillsOn, userSkills, mcpSchemas, mcpOn, mcpUser: userId, mcpScope, mcpAsk: canAsk, recallOn: toolsOn && !!row?.summary,
    endChatOn, memoryAllowed, memoryOn, calculatorOn, todoOn, askUserOn, consultOn, consultWith, projectOn, projectNotesOn, artifactsOn, visualsOn, toolsOn
  };
}

function activeBlocks(model, state) {
  const on = [
    ['project', state.projectOn], ['artifacts', state.artifactsOn], ['visuals', state.visualsOn], ['web_search', state.webSearchOn], ['reference_files', state.membankOn],
    ['chat_search', state.chatSearchOn], ['skills', state.skillsOn], ['mcp', state.mcpOn],
    ['memory', state.memoryAllowed], ['calculator', state.calculatorOn], ['todo', state.todoOn],
    ['ask_user', state.askUserOn], ['consult_model', state.consultOn], ['end_conversation', state.endChatOn]
  ];
  const out = new Set(SECTION_IDS);
  if (model.long_convo_reminder) out.add(blockId('section', 'conversation_time'));
  for (const [name, yes] of on) if (yes) out.add(blockId('tool', name));
  return out;
}

export function promptVarMap(chat, model, state, { userId = null, styleText = '', client = null } = {}) {
  const row = chat ? (db.chats.byId(chat.id) || chat) : null;
  const uid = row?.user_id || userId;
  const u = row?.user_id ? db.users.byId(row.user_id) : null;
  const project = row ? projectFor(row)?.project : null;
  return {
    ...promptVars(uid, { model, client }),
    chatTitle: row?.title && row.title !== 'New chat' ? row.title : '',
    projectName: project?.name || '',
    userInstructions: u?.instructions || '',
    memories: () => memoriesText(u),
    userMemory: state.memoryOn ? 'True' : 'False',
    projectInstructions: project?.instructions || '',
    projectNotes: project?.notes || '',
    projectFiles: () => projectFilesText(project?.id),
    artifactList: () => (row?.id && state.artifactsOn ? artifactsText(row.id) : ''),
    chatInstructions: row?.instructions || '',
    pinnedFiles: () => pinnedFilesText(row),
    responseStyle: styleText,
    conversationSummary: () => summaryText(row, !!state.recallOn),
    conversationTiming: () => (row ? conversationTiming(row.id) : ''),
    sandboxHost: () => sandboxHostText(),
    sandboxWorkspace: () => (row ? sandboxWorkspaceText(projectfiles.workspaceFor(row), String(project?.name || '')) : ''),
    referenceFiles: () => referenceFiles.filesText(),
    skills: () => workspaceSkills.skillsText(state.userSkills),
    mcpTools: () => mcp.toolsText(state.mcpUser, state.mcpScope),
    todoList: () => todoText(row ? todosOf(row.id) : []),
    consultModels: () => consultTargetsText(model, state.consultWith || [])
  };
}

export function systemPrompt(chat, model, state, { userId = null, styleText = '', callMode = false, client = null } = {}) {
  const row = chat ? (db.chats.byId(chat.id) || chat) : null;
  const vars = promptVarMap(chat, model, state, { userId, styleText, client });
  if (state.code) return codePrompt(vars, state);
  const override = callMode && (model.call_prompt || '').trim() ? model.call_prompt
    : (row?.system_override || '').trim() ? row.system_override : null;
  return renderPrompt(model.system_prompt || '', { active: activeBlocks(model, state), vars, base: override });
}

const VALUE_CAP = 400;

export function promptValues(model, userId) {
  const state = toolState({ user_id: userId }, model, {
    sandboxOn: model.sandbox_allowed !== 0,
    webSearchOn: webSearchAvailable() && model.web_search_allowed !== 0
  });
  const out = {};
  for (const [k, v] of Object.entries(promptVarMap(null, model, state, { userId }))) {
    let plain;
    try { plain = String(typeof v === 'function' ? v() : v ?? ''); } catch { plain = ''; }
    out[k] = plain.length > VALUE_CAP ? plain.slice(0, VALUE_CAP) + '…' : plain;
  }
  return out;
}

function legacyBody(id, custom, keep) {
  const rest = blockText(id).split('\n\n').slice(keep).join('\n\n');
  return custom.trim() + (rest ? '\n\n' + rest : '');
}

function upgradeModel(m, features, legacy) {
  let text = addBlocks(m.system_prompt || '', eligibleBlocks(m, features));
  if (legacy.web) text = setBlockBody(text, blockId('tool', 'web_search'), legacyBody(blockId('tool', 'web_search'), legacy.web, 2));
  if (legacy.files) text = setBlockBody(text, blockId('tool', 'reference_files'), legacyBody(blockId('tool', 'reference_files'), legacy.files, 1));
  const endNote = String(m.end_chat_prompt || '').trim();
  if (endNote) {
    const id = blockId('tool', 'end_conversation');
    text = setBlockBody(text, id, blockText(id) + '\n\nAdditional instructions from the administrator about when to end conversations:\n' + endNote);
  }
  return text === (m.system_prompt || '') ? m : { ...m, system_prompt: text };
}

function upgradeToV2(m, features) {
  const want = eligibleBlocks(m, features);
  let text = syncPrompt(m.system_prompt || '', RETIRED_IN_V2, new Set());
  text = addBlocks(text, new Set(ADDED_IN_V2.filter(id => want.has(id))));
  return text === (m.system_prompt || '') ? m : { ...m, system_prompt: text };
}

function rewriteModels(upgrade) {
  const published = getSetting('published_models', null);
  if (Array.isArray(published)) {
    const live = promptFeatures(getSetting);
    setSetting('published_models', published.map(m => upgrade(m, live)));
  }
  const draft = draftFeatures();
  let changed = 0;
  for (const m of db.models.all()) {
    const next = upgrade(m, draft);
    if (next === m) continue;
    db.models.update(m.id, { system_prompt: next.system_prompt });
    changed++;
  }
  return changed;
}

export function migratePromptBlocks() {
  const from = Number(getSetting(MIGRATION_KEY, 0));
  if (from >= MIGRATION_VERSION) return 0;
  const legacy = {
    web: String(getSetting('web_search_prompt', '') || '').trim(),
    files: String(getSetting('membank_prompt', '') || '').trim()
  };
  const changed = rewriteModels((m, features) => upgradeToV2(from < 1 ? upgradeModel(m, features, legacy) : m, features));
  setSetting(MIGRATION_KEY, MIGRATION_VERSION);
  return changed;
}