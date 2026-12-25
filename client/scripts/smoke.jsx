if (typeof globalThis.localStorage === 'undefined') {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(String(k)) ? store.get(String(k)) : null),
    setItem: (k, v) => { store.set(String(k), String(v)); },
    removeItem: (k) => { store.delete(String(k)); },
    clear: () => store.clear()
  };
}
if (typeof globalThis.window === 'undefined') {
  globalThis.window = { innerWidth: 1440, innerHeight: 900, localStorage: globalThis.localStorage };
}

import React from 'react';
import { renderToString } from 'react-dom/server';
import PromptLedger from '../src/components/dialogs/PromptLedger.jsx';
import ShortcutsModal from '../src/components/dialogs/ShortcutsModal.jsx';
import KeybindsPanel from '../src/components/settings/KeybindsPanel.jsx';
import BranchTree from '../src/components/chat/BranchTree.jsx';
import Login from '../src/components/pages/Login.jsx';
import ScheduledTasks from '../src/components/pages/ScheduledTasks.jsx';
import ChatsOverview from '../src/components/pages/ChatsOverview.jsx';
import ChatArtifacts from '../src/components/artifacts/ChatArtifacts.jsx';
import ToolCard from '../src/components/chat/ToolCard.jsx';
import TaskEditor from '../src/components/pages/TaskEditor.jsx';
import CodeView from '../src/components/code/CodeView.jsx';
import CodeFiles from '../src/components/code/CodeFiles.jsx';
import Sidebar from '../src/components/sidebar/Sidebar.jsx';
import Viewer from '../src/components/artifacts/Viewer.jsx';
import Composer from '../src/components/composer/Composer.jsx';
import ModelDropdown from '../src/components/composer/ModelDropdown.jsx';
import ModelDocs from '../src/components/pages/ModelDocs.jsx';
import Playground from '../src/components/pages/Playground.jsx';
import DocsNav from '../src/components/sidebar/DocsNav.jsx';
import { docsConfig, docsTree, docsModels } from '../src/lib/modeldocs.js';
import { AdminProvider } from '../src/components/admin/store.jsx';
import InterfaceSection from '../src/components/admin/sections/InterfaceSection.jsx';
import EventsSection from '../src/components/admin/sections/EventsSection.jsx';
import FilesSection from '../src/components/admin/sections/FilesSection.jsx';
import GuardrailsSection from '../src/components/admin/sections/GuardrailsSection.jsx';
import LauncherSection from '../src/components/admin/sections/LauncherSection.jsx';
import McpSection from '../src/components/admin/sections/McpSection.jsx';
import UsersSection from '../src/components/admin/sections/UsersSection.jsx';
import GroupsSection from '../src/components/admin/sections/GroupsSection.jsx';
import RolesSection from '../src/components/admin/sections/RolesSection.jsx';
import PermissionPicker from '../src/components/admin/people/PermissionPicker.jsx';
import Pending, { MfaRequired } from '../src/components/pages/Pending.jsx';
import TotpEnroll, { RecoveryCodes } from '../src/components/settings/TotpEnroll.jsx';
import ConfirmIdentity from '../src/components/settings/ConfirmIdentity.jsx';
import ViewFrame from '../src/components/ui/ViewFrame.jsx';
import ChatError from '../src/components/chat/ChatError.jsx';
import ShareDialog from '../src/components/dialogs/ShareDialog.jsx';
import SharedBar from '../src/components/chat/SharedBar.jsx';
import ChatHistorySection from '../src/components/admin/sections/ChatHistorySection.jsx';
import ModelsSection from '../src/components/admin/sections/ModelsSection.jsx';
import Catalog from '../src/components/admin/models/Catalog.jsx';
import Inspector from '../src/components/admin/models/Inspector.jsx';
import { EditorProvider } from '../src/components/admin/models/bind.jsx';
import GeneralTab from '../src/components/admin/models/tabs/General.jsx';
import PromptsTab from '../src/components/admin/models/tabs/Prompts.jsx';
import ToolsTab from '../src/components/admin/models/tabs/Tools.jsx';
import ReasoningTab from '../src/components/admin/models/tabs/Reasoning.jsx';
import ContextTab from '../src/components/admin/models/tabs/Context.jsx';
import SamplingTab from '../src/components/admin/models/tabs/Sampling.jsx';
import ControlsTab from '../src/components/admin/models/tabs/Controls.jsx';
import AppearanceTab from '../src/components/admin/models/tabs/Appearance.jsx';
import RoutingTab from '../src/components/admin/models/tabs/Routing.jsx';
import NetworkSection from '../src/components/admin/sections/NetworkSection.jsx';
import OverviewSection from '../src/components/admin/sections/OverviewSection.jsx';
import ReleasesSection from '../src/components/admin/sections/ReleasesSection.jsx';
import { ChangeRow, fieldLabel } from '../src/components/admin/changes/ChangeRow.jsx';
import ProvidersSection from '../src/components/admin/sections/ProvidersSection.jsx';
import QuotasSection from '../src/components/admin/sections/QuotasSection.jsx';
import RatingsSection from '../src/components/admin/sections/RatingsSection.jsx';
import EvalsSection from '../src/components/admin/sections/EvalsSection.jsx';
import QualitySection from '../src/components/admin/sections/QualitySection.jsx';
import McpTools from '../src/components/settings/McpTools.jsx';
import McpCard from '../src/components/settings/McpCard.jsx';
import AgentPanel from '../src/components/composer/AgentPanel.jsx';
import SecurityTab from '../src/components/settings/SecurityTab.jsx';
import SearchSection from '../src/components/admin/sections/SearchSection.jsx';
import SkillsSection from '../src/components/admin/sections/SkillsSection.jsx';
import SignInSection from '../src/components/admin/sections/SignInSection.jsx';
import ProvisioningSection from '../src/components/admin/sections/ProvisioningSection.jsx';
import StorageSection from '../src/components/admin/sections/StorageSection.jsx';
import UsageSection from '../src/components/admin/sections/UsageSection.jsx';
import VoiceSection from '../src/components/admin/sections/VoiceSection.jsx';

const router = { id: 'm1', display_name: 'Hub', internal_name: 'hub', kind: 'router', router_default: 'm2',
  router_rules: [{ match: 'keyword', value: 'code', modelId: 'm2', label: 'coding' }] };
const plain = { ...router, id: 'm2', display_name: 'Coder', kind: 'model', router_rules: [], router_default: '' };
const models = [router, plain];
const noop = () => {};

const cases = [];
cases.push(['PromptLedger', () => React.createElement(PromptLedger, { chatId: 'c1', modelId: 'm1', onClose: noop })]);
cases.push(['ShortcutsModal', () => React.createElement(ShortcutsModal, { prefs: {}, onClose: noop, onCustomize: noop })]);
cases.push(['KeybindsPanel', () => React.createElement(KeybindsPanel, { prefs: {}, setPref: noop })]);
cases.push(['BranchTree', () => React.createElement(BranchTree, { chatId: 'c1', onSelect: noop, onJump: noop, onClose: noop, onChanged: noop })]);
cases.push(['Login:signin', () => React.createElement(Login, { onLogin: noop, cfg: { signup: 'open', firstRun: false } })]);
cases.push(['Login:firstrun', () => React.createElement(Login, { onLogin: noop, cfg: { signup: 'open', firstRun: true } })]);
cases.push(['Login:approval', () => React.createElement(Login, { onLogin: noop, cfg: { signup: 'approval', firstRun: false } })]);
cases.push(['Pending', () => React.createElement(Pending, { user: { email: 'p@b.c', gate: 'pending' }, cfg: { appName: 'Quill' }, onUser: noop })]);
cases.push(['ShareDialog', () => React.createElement(ShareDialog, { type: 'project', id: 'p1', title: 'Roadmap', onClose: noop })]);
cases.push(['SharedBar', () => React.createElement(SharedBar, { owner: 'Ana', onCopy: noop })]);
cases.push(['MfaRequired', () => React.createElement(MfaRequired, { user: { email: 'p@b.c', gate: 'mfa' }, cfg: { appName: 'Quill' }, onUser: noop })]);
cases.push(['TotpEnroll', () => React.createElement(TotpEnroll, { onEnabled: noop, onCancel: noop })]);
for (const kind of ['password', 'code']) cases.push(['ConfirmIdentity:' + kind, () => React.createElement(ConfirmIdentity, { kind, onConfirm: noop, onCancel: noop })]);
cases.push(['ViewFrame', () => React.createElement(ViewFrame, { view: { own: { id: 'owner', name: 'owner' }, current: 'lead', roles: [{ id: 'user', name: 'user' }, { id: 'lead', name: 'Team lead' }] } })]);
cases.push(['ChatError', () => React.createElement(ChatError, { message: 'No.', reference: 'ABCD-2345', detail: 'Upstream error 401', onDismiss: noop })]);
cases.push(['Login:directory', () => React.createElement(Login, { onLogin: noop, cfg: { signup: 'closed', ldap: true, providers: [{ id: 'g', label: 'Google' }] } })]);
cases.push(['RecoveryCodes', () => React.createElement(RecoveryCodes, { codes: ['abcde-fghij', 'klmno-pqrst'] })]);
cases.push(['SharedBar:busy', () => React.createElement(SharedBar, { owner: 'Ana', busy: true, onCopy: noop })]);
const chatArts = [{ path: 'trip-plan.md', ext: 'md', size: 1200, v: 2 }, { path: 'flow.mmd', ext: 'mmd', size: 80, v: 1 }];
cases.push(['ChatArtifacts:empty', () => React.createElement(ChatArtifacts, { chatId: 'c1', files: [], onFilesChanged: noop, onClose: noop })]);
cases.push(['ChatArtifacts:list', () => React.createElement(ChatArtifacts, { chatId: 'c1', files: chatArts, projects: [{ id: 'p1', name: 'Trip' }], onFilesChanged: noop, onClose: noop })]);
cases.push(['ChatArtifacts:writing', () => React.createElement(ChatArtifacts, {
  chatId: 'c1', files: chatArts, live: { tool: 'artifact', path: 'notes.md', content: '# Notes' }, busy: true, onFilesChanged: noop, onClose: noop
})]);
cases.push(['ChatArtifacts:project', () => React.createElement(ChatArtifacts, {
  chatId: 'c1', files: [chatArts[0]], projectId: 'p1', projects: [{ id: 'p1', name: 'Trip' }], onFilesChanged: noop, onClose: noop
})]);
for (const [tool, result] of [
  ['artifact', null], ['artifact', { ok: true, name: 'trip-plan.md', v: 1 }], ['artifact_edit', { ok: true, name: 'trip-plan.md', v: 3 }],
  ['artifact', { ok: false, error: 'Bad name' }], ['project_search', { ok: true, count: 2 }], ['project_notes', { ok: true }], ['project_chats', { ok: true, count: 1 }]
]) {
  cases.push(['ToolCard:' + tool + (result ? (result.ok ? ':ok' : ':err') : ':live'), () => React.createElement(ToolCard, {
    call: { tool, name: 'trip plan', path: 'trip-plan.md', query: 'budget', text: 'Budget is 400.' }, result
  })]);
}
cases.push(['ChatsOverview:chats', () => React.createElement(ChatsOverview, { mode: 'chat', onOpen: noop, onSearch: noop, onChatsChanged: noop })]);
cases.push(['ChatsOverview:sessions', () => React.createElement(ChatsOverview, { mode: 'code', onOpen: noop, onSearch: noop, onChatsChanged: noop })]);
cases.push(['ScheduledTasks', () => React.createElement(ScheduledTasks, { onSearch: noop, onRunTask: noop, onOpenChat: noop, models: [], webSearchAvailable: true })]);
const taskModels = [{ id: 'm1', displayName: 'Local', isDefault: true, webSearchAllowed: true }, { id: 'm2', displayName: 'Other', webSearchAllowed: false }];
for (const schedule of [
  { kind: 'daily', hour: 9, minute: 0 }, { kind: 'weekdays', hour: 8, minute: 30 }, { kind: 'weekly', days: [1, 3, 5], hour: 16, minute: 0 },
  { kind: 'interval', everyMinutes: 180 }, { kind: 'once', at: Date.now() + 3600000 }
]) {
  cases.push(['TaskEditor:' + schedule.kind, () => React.createElement(TaskEditor, {
    task: { id: 't1', title: 'Probe', prompt: 'Do it', modelId: 'm2', schedule, enabled: false, webSearch: true, reuseChat: true },
    models: taskModels, webSearchAvailable: true, onClose: noop, onSaved: noop, onDelete: noop
  })]);
}
cases.push(['TaskEditor:new', () => React.createElement(TaskEditor, {
  task: { title: '', prompt: '', schedule: { kind: 'daily', hour: 9, minute: 0 }, enabled: true },
  models: taskModels, webSearchAvailable: true, onClose: noop, onSaved: noop, onDelete: noop
})]);

const kwargModel = {
  ...plain, id: 'm3', display_name: 'Tuned', badges: ['text', 'reasoning', 'web', 'code', 'long'], numCtx: 131072, kwargs: [
    { id: 'b', name: 'thinking_budget_tokens', label: 'Thinking budget', target: 'body', type: 'number', min: 1024, max: 8192, step: 1024, default: '1024', values: [], showIf: { id: 'think', value: 'true' } },
    { id: 'think', name: 'enable_thinking', label: 'Extended thinking', values: ['false', 'true'], default: 'false' },
    { id: 'eff', name: 'reasoning_effort', values: ['low', 'medium', 'high'], default: 'medium' },
    { id: 'levels', name: 'reasoning_budget_tokens', label: 'Thinking', chip: '{value}', target: 'body', type: 'number', default: '2048', values: ['0', '1024', '2048', '4096'], stops: [{ label: 'Off', value: '0', off: true }, { label: 'Low', value: '1024', off: false }, { label: 'Medium', value: '2048', off: false }, { label: 'High', value: '4096', off: false }] },
    { id: 'keep', name: 'preserve_thinking', values: ['false', 'true'], parentId: 'think', rules: [{ when: 'true', value: 'true', send: true }] }
  ]
};
cases.push(['ModelDropdown:kwargs:gateShut', () => React.createElement(ModelDropdown, {
  models: [kwargModel], currentId: 'm3', onSelect: noop, open: true, onClose: noop,
  advanced: true, kwargValues: {}, onSetKwarg: noop
})]);
cases.push(['ModelDropdown:kwargs:gateOpen', () => React.createElement(ModelDropdown, {
  models: [kwargModel], currentId: 'm3', onSelect: noop, open: true, onClose: noop,
  advanced: true, kwargValues: { think: 'true', b: '4096' }, onSetKwarg: noop
})]);

const composerProps = {
  value: '', onChange: noop, onSend: noop, onStop: noop, streaming: false,
  models, currentId: 'm2', onSelect: noop, placeholder: 'Ask anything',
  visionSupported: true,
  webSearch: false, webSearchAvailable: true, onToggleWebSearch: noop,
  styles: [], styleId: 'normal', onSelectStyle: noop, onSaveStyles: noop
};
cases.push(['Composer:idle', () => React.createElement(Composer, composerProps)]);
cases.push(['Composer:streaming', () => React.createElement(Composer, { ...composerProps, streaming: true, canSteer: true, onSteer: noop, onQueue: noop })]);
cases.push(['Composer:slash', () => React.createElement(Composer, { ...composerProps, value: '/' })]);

cases.push(['Playground:cold', () => React.createElement(Playground, { onClose: noop })]);

const artFiles = [
  { path: 'src/main.js', ext: 'js', v: 2, size: 900 },
  { path: 'README.md', ext: 'md', v: 1, size: 120 },
  { path: 'logo.png', ext: 'png', v: 1, size: 4096 }
];
cases.push(['CodeFiles:empty', () => React.createElement(CodeFiles, { chatId: 'c1', files: [], live: null, onFilesChanged: noop, onClose: noop })]);
cases.push(['CodeFiles:tree', () => React.createElement(CodeFiles, { chatId: 'c1', files: artFiles, live: null, onFilesChanged: noop, onClose: noop })]);
cases.push(['CodeFiles:writing', () => React.createElement(CodeFiles, {
  chatId: 'c1', files: artFiles, live: { path: 'src/new.js', content: 'let a = 1;\n', tool: 'create_file' },
  pending: { 'src/queued.js': 'pending text' }, busy: true, onFilesChanged: noop, onClose: noop
})]);

const oqr = (call, result) => '[[OQR:' + Buffer.from(JSON.stringify({ call, result })).toString('base64') + ']]';
const codeMessages = [
  { id: 'u1', role: 'user', content: 'Build it', attachments: [{ name: 'spec.md', url: '/u/x' }] },
  {
    id: 'a1', role: 'assistant', plan: true, created_at: 1,
    content: 'Starting.\n\n' + oqr({ tool: 'create_file', path: 'src/app.py' }, { ok: true, adds: 4, dels: 0, v: 1 })
      + oqr({ tool: 'bash', cmd: 'python src/app.py' }, { ok: false, output: 'boom', exit: 1 }) + '\n\nDone.'
  }
];
const codeProps = {
  userName: 'Ada', modelIcon: '', chatId: 'c1', chat: { id: 'c1', title: 'Build', mode: 'code' }, messages: codeMessages,
  live: null, liveCalls: [], phase: 'static', streaming: false, files: artFiles, liveFile: null, pendingFiles: {},
  onFilesChanged: noop, panelOpen: true, onTogglePanel: noop,
  scroll: { scrollRef: { current: null }, onScroll: noop, onWheel: noop, onTouchMove: noop, showJump: false, jumpDown: noop },
  composer: { value: '', onChange: noop, onSend: noop, onStop: noop, models: [kwargModel], currentId: 'm3', onSelect: noop, kwargValues: {}, onSetKwarg: noop, plan: false, onPlan: noop },
  onRename: noop, onToggleStar: noop, onDelete: noop, onRetry: noop, onOpenFile: noop, onOpenMenu: noop, onBuildPlan: noop
};
cases.push(['CodeView:fresh', () => React.createElement(CodeView, { ...codeProps, chatId: null, chat: null, messages: [], panelOpen: false })]);
cases.push(['CodeView:session', () => React.createElement(CodeView, codeProps)]);
cases.push(['CodeView:streaming', () => React.createElement(CodeView, {
  ...codeProps, streaming: true, phase: 'generating',
  live: { id: 'a2', role: 'assistant', content: 'Working on it', _streaming: true },
  liveCalls: [{ index: 0, call: { tool: 'str_replace', path: 'src/app.py' } }]
})]);
cases.push(['Sidebar:code', () => React.createElement(Sidebar, {
  user: { email: 'a@b.c', displayName: 'Ada', prefs: {} }, chats: [{ id: 'c1', title: 'Build', mode: 'code' }], mode: 'code', onMode: noop,
  onNew: noop, onOpen: noop, onDelete: noop, onToggleStar: noop, onToggle: noop, onSearch: noop, onSettings: noop, version: '28.0.0'
})]);
const folderList = [{ id: 'f1', name: 'Work' }, { id: 'f2', name: 'Ideas' }];
cases.push(['Sidebar:folders', () => React.createElement(Sidebar, {
  user: { email: 'a@b.c', displayName: 'Ada', prefs: {} }, mode: 'chat', onMode: noop, activeId: 'c1',
  chats: [{ id: 'c1', title: 'Filed chat', folderId: 'f1' }, { id: 'c2', title: 'Loose chat' }, { id: 'c3', title: 'Orphan', folderId: 'gone' }],
  folders: folderList, activeFolderId: 'f1', onCreateFolder: noop, onRenameFolder: noop, onDeleteFolder: noop, onReorderFolders: noop, onMoveToFolder: noop, onNewChatInFolder: noop,
  onNew: noop, onOpen: noop, onDelete: noop, onToggleStar: noop, onToggle: noop, onSearch: noop, onSettings: noop, version: '28.0.0'
})]);
cases.push(['Composer:folder', () => React.createElement(Composer, { ...composerProps, folder: folderList[0], onClearFolder: noop })]);
cases.push(['ArtifactsViewer:live', () => React.createElement(Viewer, {
  chatId: 'c1', path: 'src/main.js', onBack: noop, canBack: true,
  liveText: 'const x = 1;\nconst y = 2;\n', liveInfo: { path: 'src/main.js', tool: 'create_file' },
  writingElsewhere: null, onJumpToLive: noop, committed: false, fileV: 0
})]);
cases.push(['ArtifactsViewer:pending', () => React.createElement(Viewer, {
  chatId: 'c1', path: 'notes.txt', onBack: noop, canBack: false,
  liveText: null, writingElsewhere: 'other.js', onJumpToLive: noop,
  committed: false, pendingText: 'half a file', fileV: 0
})]);

const docsModelList = [
  {
    id: 'm1', displayName: 'Sonata', description: 'Everyday model', numCtx: 200000,
    docsBadge: 'latest', docsMaxOutput: 64000, docsCutoff: 'Jan 2026', docsLatency: 'Fast',
    docsThinking: 'Adaptive', docsEffort: 'high', docsBody: 'A paragraph.', docsNotes: 'One\nTwo',
    docsIds: [{ label: 'Chat API', value: 'sonata-1' }], docsPlatforms: ['Local'],
    docsLinks: [{ label: 'Announcement', url: 'https://example.invalid', ext: true }],
    docsResources: [{ title: 'Prompting', desc: 'Guidance', url: '' }],
    docsReference: [{ title: 'Pricing', desc: 'Rates', url: '' }],
    docsIn: { text: true, image: true }, docsOut: { text: true },
    docsIntelligence: 4, docsSpeed: 4, priceIn: 2, priceOut: 10, docsFeatured: true
  },
  {
    id: 'm2', displayName: 'Aria', description: 'Fast model', numCtx: 32000, docsGroup: 'Legacy models',
    docsBadge: 'legacy', docsIds: [], docsPlatforms: [], docsLinks: [], docsResources: [], docsReference: [],
    docsIn: { text: true }, docsOut: { text: true },
    docsNotice: 'Retiring soon.', docsNoticeAction: 'See Sonata', docsNoticeUrl: 'm1'
  }
];
const docsCfg = docsConfig({ sections: [{ id: 'guides', label: 'Guides', pages: [{ id: 'p1', title: 'Choosing a model', subtitle: 'How to pick', body: '# Hello\n\nBody text.' }] }] });
const makeDocsEdit = (editing) => ({
  editing, modelEdits: {}, baseModels: docsModels(docsModelList), liveModels: docsModels(docsModelList), liveCfg: docsCfg,
  setModelField: noop, setCfgField: noop, dirty: false, saving: false, error: '', start: noop, cancel: noop, save: noop
});
const docsProps = { appName: 'open-quill', onTry: noop, onNavigate: noop, onExit: noop, edit: makeDocsEdit(false) };
const docsEditProps = { ...docsProps, canEdit: true, edit: makeDocsEdit(true) };
cases.push(['ModelDocs:overview', () => React.createElement(ModelDocs, { ...docsProps, target: { kind: 'overview', id: null } })]);
cases.push(['ModelDocs:model', () => React.createElement(ModelDocs, { ...docsProps, target: { kind: 'model', id: 'm1' } })]);
cases.push(['ModelDocs:legacy', () => React.createElement(ModelDocs, { ...docsProps, target: { kind: 'model', id: 'm2' } })]);
cases.push(['ModelDocs:page', () => React.createElement(ModelDocs, { ...docsProps, target: { kind: 'page', id: 'p1' } })]);
cases.push(['ModelDocs:missing', () => React.createElement(ModelDocs, { ...docsProps, target: { kind: 'model', id: 'gone' } })]);
cases.push(['ModelDocs:admin', () => React.createElement(ModelDocs, { ...docsProps, canEdit: true, target: { kind: 'model', id: 'm1' } })]);
cases.push(['ModelDocs:adminOverview', () => React.createElement(ModelDocs, { ...docsProps, canEdit: true, target: { kind: 'overview', id: null } })]);
cases.push(['ModelDocs:editing', () => React.createElement(ModelDocs, { ...docsEditProps, target: { kind: 'model', id: 'm1' } })]);
cases.push(['DocsNav', () => React.createElement(DocsNav, {
  tree: docsTree(docsModelList, docsCfg), target: { kind: 'overview', id: null },
  onSelect: noop, onExit: noop, appName: 'open-quill'
})]);
cases.push(['DocsNav:editing', () => React.createElement(DocsNav, {
  tree: docsTree(docsModelList, docsCfg, { includeEmpty: true }), target: { kind: 'overview', id: null },
  onSelect: noop, onExit: noop, appName: 'open-quill', editing: true,
  onAddTab: noop, onAddPage: noop, onRemoveTab: noop, onRemovePage: noop, onRenameTab: noop
})]);

const ADMIN_SECTIONS = [
  ['Interface', InterfaceSection], ['Events', EventsSection], ['Files', FilesSection],
  ['Guardrails', GuardrailsSection], ['Launcher', LauncherSection], ['Mcp', McpSection],
  ['Users', UsersSection], ['Groups', GroupsSection], ['Roles', RolesSection], ['Sign-in', SignInSection], ['Provisioning', ProvisioningSection], ['Chat history', ChatHistorySection], ['Models', ModelsSection],
  ['Network', NetworkSection], ['Overview', OverviewSection], ['Providers', ProvidersSection],
  ['Quotas', QuotasSection], ['Ratings', RatingsSection], ['Search', SearchSection],
  ['Skills', SkillsSection], ['Storage', StorageSection], ['Usage', UsageSection],
  ['Voice', VoiceSection], ['Releases', ReleasesSection], ['Evaluations', EvalsSection], ['Quality', QualitySection],
];
const ALL_PERMISSIONS = ['chats.create', 'chats.edit', 'chats.delete', 'chats.export', 'chats.incognito', 'chats.inspect', 'chats.advanced', 'chats.share', 'models.unavailable', 'code.use', 'projects.create', 'projects.share', 'uploads.create', 'tasks.schedule', 'skills.create', 'skills.share', 'mcp.connect', 'tools.web_search', 'tools.mcp', 'tools.memory', 'tools.chat_search', 'tools.reference_files', 'tools.consult', 'voice.dictation', 'voice.call', 'account.delete', 'admin.panel', 'admin.models', 'admin.providers', 'admin.tools', 'admin.interface', 'admin.policy', 'admin.quality', 'admin.usage', 'admin.audit', 'admin.storage', 'admin.publish', 'admin.users', 'admin.groups'];
const adminUser = { id: 'u1', displayName: 'Admin', email: 'a@b.c', role: 'owner', owner: true, permissions: ALL_PERMISSIONS, prefs: {} };
for (const [name, Section] of ADMIN_SECTIONS) {
  cases.push(['AdminSection:' + name, () => React.createElement(
    AdminProvider, { user: adminUser, onClose: noop }, React.createElement(Section)
  )]);
}

const MODEL_TABS = [
  ['General', GeneralTab], ['Prompts', PromptsTab], ['Tools', ToolsTab], ['Reasoning', ReasoningTab],
  ['Context', ContextTab], ['Sampling', SamplingTab], ['Controls', ControlsTab], ['Appearance', AppearanceTab],
  ['Routing', RoutingTab]
];
const mixedModels = [
  { ...router, system_prompt: 'one', unavailable: 1, sunset_at: '2030-01-01', end_chat_allowed: 1, in_more_models: 1, more_models_label: 'Fast' },
  { ...plain, system_prompt: 'two', has_reasoning: 1, sandbox_allowed: 0 },
  { ...kwargModel, effort_enabled: 1, bg_enabled: 1 }
];
const legacyModel = { ...plain, id: 'm4', kwargs: [], effort_enabled: 1, effort_levels: ['low', 'high'] };
const inAdmin = (child) => React.createElement(AdminProvider, { user: adminUser, onClose: noop }, child);
const REGISTRY = ALL_PERMISSIONS.map(id => ({ id, tier: id.startsWith('admin.') ? 'admin' : 'member', category: id.startsWith('admin.') ? 'admin' : 'chats' }));
cases.push(['PermissionPicker', () => inAdmin(React.createElement(PermissionPicker, { registry: REGISTRY, value: ['chats.create'], locked: new Set(['chats.edit']), lockedNote: 'locked', onChange: noop }))]);
const editing = (list, Tab) => inAdmin(React.createElement(EditorProvider, { models: list, edit: noop }, React.createElement(Tab)));
for (const [name, Tab] of MODEL_TABS) {
  cases.push(['ModelTab:' + name + ':single', () => editing([kwargModel], Tab)]);
  cases.push(['ModelTab:' + name + ':legacy', () => editing([legacyModel], Tab)]);
  cases.push(['ModelTab:' + name + ':mixed', () => editing(mixedModels, Tab)]);
}
cases.push(['ModelsCatalog', () => inAdmin(React.createElement(Catalog))]);
const by = [{ id: 'u2', name: 'Sam' }];
const SAMPLE_CHANGES = [
  { key: 'model:m1:temperature', scope: 'model', target: 'm1', field: 'temperature', kind: 'update', before: 0.7, after: 0.4, authors: by, at: 1 },
  { key: 'model:m1:system_prompt', scope: 'model', target: 'm1', field: 'system_prompt', kind: 'update', before: 'a\nb', after: 'a\nc', authors: by },
  { key: 'model:m1:sandbox_allowed', scope: 'model', target: 'm1', field: 'sandbox_allowed', kind: 'update', before: null, after: 0, authors: [] },
  { key: 'model:m2', scope: 'model', target: 'm2', field: null, kind: 'create', before: null, after: { id: 'm2' }, authors: by },
  { key: 'model:m3', scope: 'model', target: 'm3', field: null, kind: 'delete', before: { id: 'm3' }, after: null, authors: by },
  { key: 'models:order', scope: 'model', target: null, field: 'order', kind: 'order', before: ['a'], after: ['b'], authors: by },
  { key: 'setting:voice_mic_enabled', scope: 'setting', target: 'voice_mic_enabled', field: null, kind: 'update', before: '0', after: '1', authors: by },
  { key: 'setting:greetings', scope: 'setting', target: 'greetings', field: null, kind: 'update', before: '["Hi"]', after: '[]', authors: by },
  { key: 'setting:api_key', scope: 'setting', target: 'api_key', field: null, kind: 'update', before: null, after: null, secret: true, authors: by },
  { key: 'setting:voice_stt_url', scope: 'setting', target: 'voice_stt_url', field: null, kind: 'update', before: '', after: 'http://x', authors: by },
  { key: 'theme:t1:doc', scope: 'theme', target: 't1', field: 'doc', kind: 'update', before: null, after: null, count: 3, authors: by },
  { key: 'theme:t2', scope: 'theme', target: 't2', field: null, kind: 'create', before: null, after: { name: 'Ocean' }, authors: by },
  { key: 'themes:active', scope: 'theme', target: 't2', field: 'active', kind: 'update', before: 'Anthropic', after: 'Ocean', authors: by }
];
cases.push(['ChangeRows:selectable', () => React.createElement('ul', null, SAMPLE_CHANGES.map(c =>
  React.createElement(ChangeRow, { key: c.key, change: c, checked: true, onToggle: noop, label: fieldLabel(c), ago: '2m' })))]);
cases.push(['ChangeRows:history', () => React.createElement('ul', null, SAMPLE_CHANGES.map(c =>
  React.createElement(ChangeRow, { key: c.key, change: c, label: fieldLabel(c) })))]);
cases.push(['ModelsInspector:idle', () => inAdmin(React.createElement(Inspector, { models: [] }))]);
cases.push(['ModelsInspector:single', () => inAdmin(React.createElement(Inspector, { models: [kwargModel] }))]);
cases.push(['ModelsInspector:mixed', () => inAdmin(React.createElement(Inspector, { models: mixedModels }))]);

const mcpServer = {
  id: 's1', name: 'Notes', slug: 'notes', transport: 'http', url: 'http://localhost:8931/mcp', status: 'connected', enabled: true,
  tools: [
    { name: 'read_note', description: 'Read a note', mode: 'on', annotations: { readOnlyHint: true }, inputSchema: { type: 'object', required: ['name'], properties: { name: { type: 'string' } } } },
    { name: 'delete_note', description: 'Delete a note', mode: 'ask', annotations: { destructiveHint: true }, inputSchema: { type: 'object', properties: {} } },
    { name: 'save_note', mode: 'off', inputSchema: {} }
  ]
};
cases.push(['McpTools', () => React.createElement(McpTools, { server: mcpServer, onSetMode: noop, onTry: noop })]);
cases.push(['McpCard:own', () => React.createElement(McpCard, { server: mcpServer, onSetMode: noop, onTry: noop })]);
cases.push(['McpCard:workspace', () => React.createElement(McpCard, { server: { ...mcpServer, status: 'error', error: 'Nothing is listening at that address.' }, readOnly: true })]);
cases.push(['AgentPanel:approval', () => React.createElement(AgentPanel, { question: { id: 'q', approval: { server: 'Notes', tool: 'delete_note', name: 'mcp_notes_delete_note', args: '{"name":"groceries"}' } }, onAnswer: noop, onSkip: noop })]);
cases.push(['SecurityTab:review', () => React.createElement(SecurityTab, { user: adminUser, onUpdated: noop, reviewNotice: true })]);

let failed = 0;
for (const [name, make] of cases) {
  try {
    renderToString(make());
    console.log('  ok    ' + name);
  } catch (e) {
    failed++;
    console.error('  CRASH ' + name + ' -> ' + e.message);
  }
}
if (failed) {
  console.error(`\nsmoke: ${failed} component(s) crashed while rendering.`);
  process.exit(1);
}
console.log('\nsmoke: all ' + cases.length + ' components render.');