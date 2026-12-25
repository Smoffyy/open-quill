import React, { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo, lazy, Suspense } from 'react';
import { api, SESSION_EXPIRED, ACCOUNT_GATED, TAB_ID } from './lib/api.js';
import { can } from './lib/permissions.js';
import { claimStorage, clearPrivateStorage } from './lib/privacy.js';
import { newerVersion, syncDelay, draftReloads, DRAFT_SETTLE_MS } from './lib/configsync.js';
import { setWsSender, publishPresence, publishFrame, onFrame } from './lib/wsbus.js';
import { t, tk, getLang, fmtNumber } from './i18n.jsx';
import { withClient } from './lib/clientctx.js';
import { useOledGuard } from './lib/useoled.js';
import { applyPrefs, prefersDark, appFontId, takeSettingsToReopen } from './lib/prefs.js';
import { layoutOf } from './lib/layout.js';
import { LayoutContext } from './lib/uselayout.js';
import { kwargValuesArr, defaultValueOf, isRange, kwargAccepts } from './lib/kwargs.js';
import Login from './components/pages/Login.jsx';
import Pending, { MfaRequired } from './components/pages/Pending.jsx';
import Sidebar from './components/sidebar/Sidebar.jsx';
import AppBackground from './components/chat/AppBackground.jsx';
import Composer from './components/composer/Composer.jsx';
import AgentPanel from './components/composer/AgentPanel.jsx';
import { planRecords, groupPlans, latestPlanRef } from './lib/agentpanel.js';
import QuickPrompts from './components/chat/QuickPrompts.jsx';
import CompactingBar from './components/chat/CompactingBar.jsx';
import EngineStrip from './components/chat/EngineStrip.jsx';
import ThreadSkeleton from './components/chat/ThreadSkeleton.jsx';
import SummaryModal from './components/dialogs/SummaryModal.jsx';
import ShareDialog from './components/dialogs/ShareDialog.jsx';
import SharedBar from './components/chat/SharedBar.jsx';
import { ssoMessage } from './lib/ssomessages.js';
import CommandPalette from './components/dialogs/CommandPalette.jsx';
import { computeActiveBg } from './lib/appbg.js';
import { nextTheme } from './lib/palettes.js';
import { presetId } from './lib/presets.js';
import Disclaimer from './components/chat/Disclaimer.jsx';
import { ThemeProvider } from './lib/theme/store.jsx';
import ThemeSlot from './components/builder/ThemeSlot.jsx';

import ContextRing from './components/chat/ContextRing.jsx';
import Message from './components/chat/Message.jsx';
import TopbarActions from './components/chat/TopbarActions.jsx';
import SettingsModal from './components/settings/SettingsModal.jsx';
import PromptLedger from './components/dialogs/PromptLedger.jsx';
import DocModal from './components/dialogs/DocModal.jsx';
import NotFound from './components/pages/NotFound.jsx';
import CodeView from './components/code/CodeView.jsx';
import ChatControls from './components/chat/ChatControls.jsx';
import ModelDropdown from './components/composer/ModelDropdown.jsx';
import ModelPickerSlot from './components/composer/ModelPickerSlot.jsx';
import CallPanel from './components/chat/CallPanel.jsx';
import ChatsOverview from './components/pages/ChatsOverview.jsx';
import ArtifactsLibrary from './components/artifacts/ArtifactsLibrary.jsx';
import ChatArtifacts from './components/artifacts/ChatArtifacts.jsx';
import ScheduledTasks from './components/pages/ScheduledTasks.jsx';
import Tip from './components/ui/Tip.jsx';
import ProjectsPanel from './components/pages/ProjectsPanel.jsx';
import SearchModal from './components/dialogs/SearchModal.jsx';
import Island from './components/ui/Island.jsx';
import ConfirmHost from './components/ui/ConfirmHost.jsx';
import Lightbox from './components/dialogs/Lightbox.jsx';
import FilePreview from './components/dialogs/FilePreview.jsx';
import ShortcutsModal from './components/dialogs/ShortcutsModal.jsx';
import ThreadRail from './components/chat/ThreadRail.jsx';
import ThreadFind from './components/chat/ThreadFind.jsx';
import ChatTopbar from './components/chat/ChatTopbar.jsx';
import Greeting from './components/chat/Greeting.jsx';
import { SEASON_ICONS } from './components/chat/seasonlabels.js';
import { useSeason } from './lib/useseason.js';
import ChatError from './components/chat/ChatError.jsx';
import ViewFrame from './components/ui/ViewFrame.jsx';
import { unsavedError, withoutFailure } from './lib/chaterrors.js';
import QueuedMessages from './components/chat/QueuedMessages.jsx';
import ChordHint from './components/ui/ChordHint.jsx';
import Outline from './components/chat/Outline.jsx';
import { buildOutline } from './lib/outline.js';
import { railItems } from './lib/threadmeta.js';
import { useDrafts } from './lib/drafts.js';
import { statusDelayEnabled } from './lib/status.js';
import { resolveReveal, revealSpeedMs } from './lib/reveal.js';
import { comboKeys, comboLabel, resolveKeybinds } from './lib/keybinds.js';
import { useKeybinds, isTypingTarget } from './lib/keyboard.js';
import { hasOpenLayer } from './lib/dismiss.js';
import { useThreadScroll } from './lib/threadscroll.js';
import { useGenMirror } from './lib/genmirror.js';
import { useLiveTools, EMPTY_CALLS } from './lib/livetools.js';
import { dispatchWs } from './lib/wsmessages.js';
import { createLru } from './lib/lru.js';
import { useTurnMeta } from './lib/turnmeta.js';
import { useTurnStream } from './lib/turnstream.js';
import { useOverlays, usePopstate } from './lib/useroute.js';
import { parseRoute, shouldResetPath, pathForAdmin, pathForChat, pathForCode, pathForProject, pathForLibrary, HOME_PATH, CODE_HOME_PATH, homePath, isCodeView, LIBRARY_PAGES } from './lib/route.js';
import { hasMath, katexPlugin, ensureKatex } from './lib/mathjs.js';
import { docsConfig, docsTree, docsPath, parseDocsPath } from './lib/modeldocs.js';
import { useDocsEdit } from './lib/docsedit.js';
import { useSocket } from './lib/socket.js';
import BranchTree from './components/chat/BranchTree.jsx';
import { collectTags } from './lib/chattags.js';
import { readUnread, writeUnread, addUnread, removeUnread, shouldNotify, notifyPermission, showNotification, titleWithUnread, notify, dismissNotice } from './lib/notify.js';
import { askConfirm } from './lib/confirm.js';
import { blocksModel, isPriced, limitReached, loadUsage, setUsage, useUsage } from './lib/usage.js';
import { copyText } from './lib/clipboard.js';
import { plainContent } from './lib/oqr.js';
import { Down, Compact, Ghost, Search, Menu, Sliders, Fork, Panel, Copy, TextIcon, Expand, Artifact } from './components/ui/icons.jsx';
import { setCustomFavicon } from './lib/favicon.js';
import BrandMark from './components/ui/BrandMark.jsx';
import { SKELETON_DELAY } from './lib/skeleton.js';

const SetupGuide = lazy(() => import('./components/setup/SetupGuide.jsx'));
const BuildMode = lazy(() => import('./components/builder/BuildMode.jsx'));
const ModelDocs = lazy(() => import('./components/pages/ModelDocs.jsx'));
const AdminPanel = lazy(() => import('./components/admin/AdminApp.jsx'));
const Playground = lazy(() => import('./components/pages/Playground.jsx'));
const SeasonScene = lazy(() => import('./components/chat/SeasonScene.jsx'));

const IMPORT_ERRORS = {
  __proto__: null,
  format: tk('That file is not a chat export from Open Quill, ChatGPT or Claude.'),
  zip: tk('That ZIP could not be read. Unpack it and pick conversations.json instead.')
};
const THREAD_SWAP_DELAY = 90;
const THREAD_SWAP_MAX = 600;
const HEAVY_THREAD_CHARS = 40000;
function warn(message) {
  notify(message || t('Could not save these changes.'), { kind: 'warn' });
}

const DEFAULT_CFG = { appName: 'open-quill', disclaimer: tk('Assistants can make mistakes, double-check responses.'), greetings: [tk('How can I help you?')], appIcon: '', supportContact: '', quickPrompts: [], version: '' };

export default function App() {
  const [user, setUser] = useState(undefined);
  const ready = !!user && !user.gate;
  const userRef = useRef(undefined);
  useEffect(() => { userRef.current = user; }, [user]);
  useEffect(() => {
    if (!user) return;
    const q = new URLSearchParams(location.search);
    const linked = q.get('sso') === 'linked';
    const code = q.get('sso_error');
    if (!linked && !code) return;
    history.replaceState({}, '', location.pathname + location.hash);
    if (linked) notify(t('Sign-in method linked'), { kind: 'success' });
    else notify(ssoMessage(code), { kind: 'error' });
  }, [user?.id]);
  const [models, setModels] = useState([]);
  const [modelsReady, setModelsReady] = useState(false);
  const [currentId, setCurrentId] = useState(null);
  const [chatRemovedModel, setChatRemovedModel] = useState(null);
  const modelsRef = useRef([]);
  const modelsLoadedRef = useRef(false);
  const pendingModelCheck = useRef(null);
  const pickModel = useCallback((id) => { setChatRemovedModel(null); setCurrentId(id); }, []);
  const modelById = useMemo(() => {
    const m = new Map();
    for (const x of models) m.set(x.id, x);
    return m;
  }, [models]);
  useEffect(() => {
    modelsRef.current = models;
    if (models.length) modelsLoadedRef.current = true;
  }, [models]);
  useEffect(() => {
    if (!models.length) return;
    const p = pendingModelCheck.current;
    if (!p) return;
    pendingModelCheck.current = null;
    resolveLastModel(p);
  }, [models]);
  const ghostModels = useRef(new Map());
  const resolveMsgModel = useCallback((msg, fallback) => {
    const live = modelById.get(msg.model_id);
    if (live) return live;
    if (msg.role === 'assistant' && (msg.model_name || msg.model_icon)) {
      const key = (msg.model_id || '') + '|' + (msg.model_name || '') + '|' + (msg.model_icon || '');
      let g = ghostModels.current.get(key);
      if (!g) {
        g = { id: msg.model_id || 'imported', displayName: msg.model_name || t('Removed model'), staticIcon: msg.model_icon || '', showName: !msg.model_id, removed: true };
        ghostModels.current.set(key, g);
      }
      return g;
    }
    return fallback;
  }, [modelById]);
  const sidebarFns = useRef({});
  const sbNewChat = useCallback((...a) => { setLibPage(null); setDocsTarget(null); sidebarFns.current.newChat(...a); }, []);
  const sbOpenChat = useCallback((...a) => { setLibPage(null); setDocsTarget(null); sidebarFns.current.openChat(...a); }, []);
  const sbDeleteChat = useCallback((...a) => sidebarFns.current.deleteChat(...a), []);
  const sbToggleStar = useCallback((...a) => sidebarFns.current.toggleStar(...a), []);
  const sbLogout = useCallback((...a) => sidebarFns.current.logout(...a), []);
  const sbMoveToProject = useCallback((...a) => sidebarFns.current.moveChatToProject(...a), []);
  const sbCreateFolder = useCallback(() => sidebarFns.current.createFolder(), []);
  const sbRenameFolder = useCallback((...a) => sidebarFns.current.renameFolder(...a), []);
  const sbDeleteFolder = useCallback((...a) => sidebarFns.current.deleteFolder(...a), []);
  const sbReorderFolders = useCallback((...a) => sidebarFns.current.reorderFolders(...a), []);
  const sbMoveToFolder = useCallback((...a) => sidebarFns.current.moveChatToFolder(...a), []);
  const sbNewChatInFolder = useCallback((id) => { setLibPage(null); setDocsTarget(null); sidebarFns.current.newChat(false, id); }, []);
  const sbToggleArchive = useCallback((...a) => sidebarFns.current.toggleArchive(...a), []);
  const sbSetTags = useCallback((...a) => sidebarFns.current.setChatTags(...a), []);
  const sbShareChat = useCallback((...a) => sidebarFns.current.shareChat(...a), []);
  const navTo = useCallback((to) => {
    setMobileDrawer(false);
    const library = LIBRARY_PAGES.includes(to);
    if (library) sidebarFns.current.alignMode(isCodeView(to));
    setDocsTarget(to === 'docs' ? { kind: 'overview', id: null } : null);
    if (to !== 'projects') { setShowProjects(false); setProjectOpenId(null); }
    setLibPage(library ? to : null);
    if (library) {
      if (location.pathname !== pathForLibrary(to)) history.pushState({}, '', pathForLibrary(to));
    } else if (to !== 'projects' && to !== 'docs' && ['projects', 'docs', ...LIBRARY_PAGES].some(v => shouldResetPath(v, location.pathname))) {
      history.pushState({}, '', HOME_PATH);
    }
  }, []);
  const sbProjects = useCallback(() => { navTo('projects'); sidebarFns.current.openProjects(null); }, [navTo]);
  const sbOpenProject = useCallback((id) => { navTo('projects'); sidebarFns.current.openProjects(id); }, [navTo]);
  const sbNewProject = useCallback(() => { navTo('projects'); sidebarFns.current.newProject(); }, [navTo]);
  const onSearchCb = useCallback(() => setShowSearch(true), []);
  const onToggleSidebarCb = useCallback(() => setCollapsed(c => !c), []);
  const onMobileCloseCb = useCallback(() => setMobileDrawer(false), []);
  const openSettings = useCallback((tab = 'general', opts) => { setMobileDrawer(false); setSettings({ tab, ...opts }); }, []);
  const onSettingsCb = useCallback(() => openSettings('general'), [openSettings]);
  const onUsageCb = useCallback(() => openSettings('usage'), [openSettings]);
  const onSkillsCb = useCallback(() => openSettings('skills'), [openSettings]);
  const onVersionCb = useCallback(() => openSettings('version'), [openSettings]);
  const rememberPage = useCallback((chatOnly) => {
    if (['admin', 'playground', 'docs'].some(v => shouldResetPath(v, location.pathname))) return;
    const here = location.pathname + location.search;
    const view = parseRoute(location.pathname).view;
    screenReturn.current = !chatOnly || view === 'home' || view === 'chat' || view === 'code' ? here : HOME_PATH;
  }, []);
  const onDocsCb = useCallback(() => {
    rememberPage(true);
    navTo('docs');
    history.pushState({}, '', '/docs');
  }, [navTo, rememberPage]);
  const onDocsNav = useCallback((target) => {
    history.pushState({}, '', docsPath(target));
    setDocsTarget(target);
  }, []);
  const onDocsExit = useCallback(() => {
    setDocsTarget(null);
    if (shouldResetPath('docs', location.pathname)) history.pushState({}, '', screenReturn.current);
  }, []);
  const onAdminCb = useCallback((section) => {
    setMobileDrawer(false);
    rememberPage();
    const target = typeof section === 'string' ? section : '';
    history.pushState({}, '', pathForAdmin(target));
    setShowAdmin(true);
    if (target) window.dispatchEvent(new PopStateEvent('popstate'));
  }, [rememberPage]);
  const onPlaygroundCb = useCallback(() => { setMobileDrawer(false); rememberPage(); history.pushState({}, '', '/playground'); setShowPlayground(true); }, [rememberPage]);
  const onCreditsCb = useCallback(() => { setMobileDrawer(false); setDocModal('credits'); }, []);
  const onChangelogCb = useCallback(() => { setMobileDrawer(false); setDocModal('changelog'); }, []);
  const onLicenseCb = useCallback(() => { setMobileDrawer(false); setDocModal('license'); }, []);
  const onPrivacyCb = useCallback(() => { setMobileDrawer(false); setDocModal('privacy'); }, []);
  const onChatsOverviewCb = useCallback(() => navTo(codeModeRef.current ? 'sessions' : 'chats'), [navTo]);
  const onArtifactsCb = useCallback(() => navTo('artifacts'), [navTo]);
  const onScheduledCb = useCallback(() => navTo('scheduled'), [navTo]);
  const onModeCb = useCallback((mode) => sidebarFns.current.switchMode(mode), []);
  const toggleCodePanel = useCallback(() => setCodePanel(o => {
    const narrow = window.matchMedia && window.matchMedia('(max-width: 768px)').matches;
    try { if (!narrow) localStorage.setItem('oq-code-panel', o ? '0' : '1'); } catch {}
    return !o;
  }), []);

  const [extended, setExtended] = useState(false);
  const [kwargValues, setKwargValues] = useState({});
  const reasoningEffort = kwargValues.effort || '';
  const setKwarg = useCallback((id, value) => setKwargValues(prev => ({ ...prev, [id]: value })), []);
  const setReasoningEffort = useCallback((value) => setKwargValues(prev => ({ ...prev, effort: typeof value === 'function' ? value(prev.effort || '') : value })), []);
  const [bgVisible, setBgVisible] = useState(false);
  const [chats, setChats] = useState([]);
  const [unread, setUnread] = useState(readUnread);
  const [chatsLoaded, setChatsLoaded] = useState(false);
  const [activeId, setActiveId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [safetyFlagged, setSafetyFlagged] = useState(false);
  const [safetyChecking, setSafetyChecking] = useState(false);
  const [safetyReason, setSafetyReason] = useState('');
  const [chatEnded, setChatEnded] = useState(false);
  const [asks, setAsks] = useState({});
  const setAsk = useCallback((chatId, q) => setAsks(a => {
    if (q) return { ...a, [chatId]: q };
    if (!(chatId in a)) return a;
    const next = { ...a };
    delete next[chatId];
    return next;
  }), []);
  const [ctlOpen, setCtlOpen] = useState(false);
  const [chatGenParams, setChatGenParams] = useState(null);
  const [chatSysOverride, setChatSysOverride] = useState('');
  const [chatEndedReason, setChatEndedReason] = useState('');
  const [queuedList, setQueuedList] = useState([]);
  const queuedListRef = useRef([]);
  const setQueue = (updater) => setQueuedList(prev => { const next = typeof updater === 'function' ? updater(prev) : updater; queuedListRef.current = next; return next; });
  const chatCache = useRef(null);
  if (!chatCache.current) chatCache.current = createLru(25);
  const cacheChat = (id, entry) => chatCache.current.merge(id, entry);
  const sendRef = useRef(null);
  const resumeRef = useRef(null);
  const genOptsRef = useRef({});
  const [canContinue, setCanContinue] = useState(false);
  const [compareIds, setCompareIds] = useState([]);
  const compareRef = useRef(null);
  const styleId = user?.prefs?.styleId || 'normal';
  const setStyleId = (id) => updatePref('styleId', id);
  const saveStyles = async (list) => {
    const { styles } = await api.put('/api/me/styles', { styles: list });
    setUser(u => ({ ...u, styles }));
  };
  const [collapsed, setCollapsed] = useState(false);
  const [mobileDrawer, setMobileDrawer] = useState(false);
  const { settings, setSettings, docModal: askedDoc, setDocModal, settingsOpen, applyHash } = useOverlays();
  const docModal = askedDoc === 'changelog' && !can(user, 'admin.panel') ? null : askedDoc;
  useEffect(() => { if (user && askedDoc && !docModal) setDocModal(null); }, [user, askedDoc, docModal, setDocModal]);
  const screenReturn = useRef(HOME_PATH);
  const kbHandlers = useRef({});
  const [chordHint, setChordHint] = useState(null);
  const turnMeta = useTurnMeta();
  useEffect(() => { turnMeta.setRoute(null); }, [activeId, turnMeta.setRoute]);
  const [ledgerPrompt, setLedgerPrompt] = useState(false);
  const [docsTarget, setDocsTarget] = useState(null);
  const [skills, setSkills] = useState([]);
  const loadSkills = useCallback(() => api.get('/api/skills').then(r => setSkills(r.skills || [])).catch(() => {}), []);
  const toggleSkill = useCallback(async (sk) => {
    if (sk.scope === 'workspace') { notify(t('Workspace skills are managed in the admin panel.')); return; }
    try { await api.patch('/api/skills/' + sk.id, { enabled: !sk.enabled }); loadSkills(); }
    catch { notify(t('Could not update the skill.')); }
  }, [loadSkills]);
  const [connectors, setConnectors] = useState([]);
  const [chatMcpOff, setChatMcpOff] = useState([]);
  const loadConnectors = useCallback(() => api.get('/api/mcp')
    .then(r => setConnectors((r.servers || []).filter(s => s.enabled !== false).map(s => ({ id: s.id, name: s.name, status: s.status || 'new', tools: (s.tools || []).length, scope: s.scope }))))
    .catch(() => {}), []);
  const onSettingsClosed = useCallback(() => { setSettings(null); loadSkills(); loadConnectors(); loadModels(); }, [loadSkills, loadConnectors]);
  useEffect(() => { if (ready) { loadSkills(); loadConnectors(); } }, [ready, loadSkills, loadConnectors]);
  useEffect(() => onFrame('mcp_status', (f) => setConnectors(list => list.map(c => (c.id === f.id ? { ...c, status: f.status, tools: f.toolCount } : c)))), []);
  const [showAdmin, setShowAdmin] = useState(false);
  const [showPlayground, setShowPlayground] = useState(false);
  const [notFound, setNotFound] = useState(() => parseRoute(location.pathname).view === 'notfound');
  const [focusTick, setFocusTick] = useState(0);
  const [cfg, setCfg] = useState(DEFAULT_CFG);
  const layout = layoutOf(cfg.uiPreset);
  const speech = useMemo(() => ({
    server: !!cfg.voiceCall && cfg.voiceTts === 'server' && can(user, 'voice.call'), ttsVoice: cfg.voiceTtsVoice || '', ttsSpeed: cfg.voiceTtsSpeed || 1
  }), [cfg.voiceCall, cfg.voiceTts, cfg.voiceTtsVoice, cfg.voiceTtsSpeed, user]);
  const docsCfg = useMemo(() => docsConfig(cfg.modelDocsConfig), [cfg.modelDocsConfig]);
  const docsEdit = useDocsEdit(models, docsCfg, { onSaved: async () => { await loadModels(); await loadAppConfig(); } });
  const docsNavTree = useMemo(() => docsTree(docsEdit.liveModels, docsEdit.liveCfg, { includeEmpty: docsEdit.editing }),
    [docsEdit.liveModels, docsEdit.liveCfg, docsEdit.editing]);
  const docsAddTab = useCallback(() => {
    docsEdit.setCfgField('sections', [...docsEdit.liveCfg.sections, { id: 'tab-' + Date.now().toString(36), label: '', pages: [] }]);
  }, [docsEdit]);
  const docsAddPage = useCallback((sectionId) => {
    const id = 'page-' + Date.now().toString(36);
    docsEdit.setCfgField('sections', docsEdit.liveCfg.sections.map(s => (s.id === sectionId
      ? { ...s, pages: [...s.pages, { id, title: '', subtitle: '', body: '' }] }
      : s)));
    onDocsNav({ kind: 'page', id });
  }, [docsEdit]);
  const docsRemoveTab = useCallback((sectionId) => {
    docsEdit.setCfgField('sections', docsEdit.liveCfg.sections.filter(s => s.id !== sectionId));
  }, [docsEdit]);
  const docsRemovePage = useCallback((sectionId, pageId) => {
    docsEdit.setCfgField('sections', docsEdit.liveCfg.sections.map(s => (s.id === sectionId
      ? { ...s, pages: s.pages.filter(p => p.id !== pageId) }
      : s)));
  }, [docsEdit]);
  const docsRenameTab = useCallback((sectionId, label) => {
    docsEdit.setCfgField('sections', docsEdit.liveCfg.sections.map(s => (s.id === sectionId ? { ...s, label } : s)));
  }, [docsEdit]);
  const [authCtx, setAuthCtx] = useState(null);
  const usage = useUsage();
  const beforeLimit = useRef(null);
  const [greeting, setGreeting] = useState(DEFAULT_CFG.greetings[0]);
  const seasonal = useSeason(cfg, can(user, 'admin.panel'));
  const [codeMode, setCodeMode] = useState(() => isCodeView(parseRoute(location.pathname).view));
  const codeModeRef = useRef(codeMode);
  const modeViews = useRef({});
  useEffect(() => { codeModeRef.current = codeMode; }, [codeMode]);
  const [codePanel, setCodePanel] = useState(() => {
    if (window.matchMedia && window.matchMedia('(max-width: 768px)').matches) return false;
    try { return localStorage.getItem('oq-code-panel') === '1'; } catch { return false; }
  });
  const [planMode, setPlanMode] = useState(false);
  const modeChats = useMemo(() => chats.filter(c => (c.mode === 'code') === codeMode), [chats, codeMode]);
  const allTags = useMemo(() => collectTags(chats), [chats]);
  const unreadChats = useMemo(() => unread.filter(id => id !== activeId && chats.some(c => c.id === id && !c.archived)), [unread, chats, activeId]);
  const changeUnread = (fn) => setUnread(list => {
    const next = fn(list);
    if (next !== list) writeUnread(next);
    return next;
  });
  useEffect(() => { if (activeId) changeUnread(list => removeUnread(list, activeId)); }, [activeId]);
  useEffect(() => {
    if (!codeMode || !currentId) return;
    if (models.find(m => m.id === currentId)?.codeAllowed !== false) return;
    const fit = models.filter(m => m.codeAllowed !== false && (m.kind !== 'router' || can(user, 'admin.panel')));
    const next = fit.find(m => m.isDefault) || fit[0];
    if (next) setCurrentId(next.id);
  }, [codeMode, models, currentId, user]);
  const [webSearch, setWebSearch] = useState(false);
  const [files, setFiles] = useState([]);
  const [pendingFiles, setPendingFiles] = useState({});
  const liveTools = useLiveTools();
  const { file: liveFile, call: liveCall, calls: liveCalls, clear: clearLive } = liveTools;
  const [stopping, setStopping] = useState(false);
  const [compacting, setCompacting] = useState(false);
  const [hasSummary, setHasSummary] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [chatPins, setChatPins] = useState([]);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [shareTarget, setShareTarget] = useState(null);
  const [chatShared, setChatShared] = useState(null);
  const [copying, setCopying] = useState(false);
  const [sharedTick, setSharedTick] = useState(0);
  const [waiting, setWaiting] = useState(0);
  const [callOpen, setCallOpen] = useState(false);
  const [callRender, setCallRender] = useState(false);
  useEffect(() => {
    if (callOpen) { setCallRender(true); return; }
    if (!callRender) return;
    const id = setTimeout(() => setCallRender(false), 300);
    return () => clearTimeout(id);
  }, [callOpen, callRender]);
  const [artifactFocus, setArtifactFocus] = useState(null);
  const [artPanel, setArtPanel] = useState(false);
  const [incognito, setIncognito] = useState(false);
  const [incognitoContext, setIncognitoContext] = useState(null);
  const heldFiles = useRef(new Set());
  const [libPage, setLibPage] = useState(null);
  const runTask = useCallback(async (task) => {
    try {
      const r = await api.post('/api/tasks/' + task.id + '/run', {});
      setLibPage(null);
      await sidebarFns.current.openChat(r.chatId);
    } catch (e) { notify(e?.message ? t(e.message) : t('Could not run the task.'), { kind: 'warn' }); }
  }, []);
  const sidebarCombo = React.useMemo(() => {
    const c = resolveKeybinds(user?.prefs).toggleSidebar;
    return c ? comboKeys(c).join('+') : '';
  }, [user?.prefs]);
  const [projects, setProjects] = useState([]);
  const [projectsReady, setProjectsReady] = useState(false);
  const [folders, setFolders] = useState([]);
  const [newChatFolder, setNewChatFolder] = useState(null);
  const newChatFolderRef = useRef(null);
  const pickChatFolder = (id) => { newChatFolderRef.current = id; setNewChatFolder(id); };
  const [showProjects, setShowProjects] = useState(false);
  const [projectOpenId, setProjectOpenId] = useState(null);
  const [projectCreate, setProjectCreate] = useState(false);
  const [currentProject, setCurrentProject] = useState(null);
  const [cmdkOpen, setCmdkOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [findMatches, setFindMatches] = useState(null);
  const [treeOpen, setTreeOpen] = useState(false);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [kbFocus, setKbFocus] = useState(null);
  const lastDarkPalette = useRef('');
  const kbFocusRef = useRef(null);
  useEffect(() => { kbFocusRef.current = kbFocus; }, [kbFocus]);
  useEffect(() => {
    const root = document.documentElement;
    root.toggleAttribute('data-oq-focus', focusMode);
    if (!focusMode) return undefined;
    const esc = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || isTypingTarget(document.activeElement) || hasOpenLayer()) return;
      setFocusMode(false);
    };
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('keydown', esc); root.removeAttribute('data-oq-focus'); };
  }, [focusMode]);
  const onFindMatches = useCallback((ids) => setFindMatches(ids), []);
  const closeFind = useCallback(() => { setFindOpen(false); setFindMatches(null); }, []);
  const msgActions = useRef({});
  const railList = useMemo(() => railItems(messages), [messages]);
  const outline = useMemo(() => buildOutline(messages), [messages]);
  const findRevision = useMemo(() => {
    let n = 0;
    for (const m of messages) n += m.content ? m.content.length : 0;
    return messages.length + ':' + n;
  }, [messages]);
  const heavyThread = useMemo(() => {
    if (messages.length > 24) return true;
    let chars = 0;
    for (const m of messages) {
      chars += (m.content ? m.content.length : 0) + (m.reasoning ? m.reasoning.length : 0);
      if (chars > HEAVY_THREAD_CHARS) return true;
    }
    return false;
  }, [messages]);
  useEffect(() => {
    const prev = document.querySelectorAll('.msg.kb-focus');
    prev.forEach(el => el.classList.remove('kb-focus'));
    if (!kbFocus) return;
    const el = document.querySelector('[data-mid="' + kbFocus + '"]');
    if (el) el.classList.add('kb-focus');
  }, [kbFocus, messages]);
  useEffect(() => { setKbFocus(null); }, [activeId]);
  const msgKeysOn = user?.prefs?.msgKeys !== false;
  useEffect(() => { if (!msgKeysOn) setKbFocus(null); }, [msgKeysOn]);

  const { telemetry, promptTokens: livePrompt, status: modelStatus, steers: liveSteers, route: routeInfo } = turnMeta;
  const [chatErrors, setChatErrors] = useState({});

  const handleWsRef = useRef(null);
  const onWsMessage = useCallback((m) => handleWsRef.current?.(m), []);
  const shouldReconnect = useCallback(() => !!userRef.current, []);
  const socket = useSocket({ onMessage: onWsMessage, shouldReconnect });
  const { connect, send: socketSend } = socket;
  useEffect(() => { setWsSender(socketSend); return () => setWsSender(null); }, [socketSend]);
  const configVersion = useRef(0);
  const configTimer = useRef(null);
  const draftTimer = useRef(null);
  const draftDue = useRef(new Set());
  useEffect(() => () => { clearTimeout(configTimer.current); clearTimeout(draftTimer.current); }, []);
  const getCurrentModelId = useCallback(() => currentIdRef.current, []);
  const mirror = useGenMirror(getCurrentModelId);
  const { busyChats, peek, queueRec, dropRec } = mirror;
  const replyActivity = useRef(new Map());
  const replyFinished = useRef(new Set());
  useEffect(() => {
    const live = replyActivity.current;
    const finished = replyFinished.current;
    for (const id of finished) if (!busyChats.includes(id)) finished.delete(id);
    for (const id of busyChats) {
      const chat = id === activeId || finished.has(id) ? null : chats.find(c => c.id === id);
      const text = chat ? replyNotice(chat, 'busy') : null;
      if (!chat || live.get(id) === text) continue;
      live.set(id, text);
      notify(text, { key: 'reply:' + id, icon: 'chat', progress: true, onClick: () => sbOpenChat(id) });
    }
    for (const id of live.keys()) {
      if (id !== activeId && busyChats.includes(id)) continue;
      live.delete(id);
      dismissNotice('reply:' + id);
    }
  }, [busyChats, activeId, chats]);
  const nextTurnPending = useRef(false);
  const selectingRef = useRef(false);
  const hasSelectionRef = useRef(false);
  const canFollow = useCallback(() => !selectingRef.current && !hasSelectionRef.current, []);
  const revealStyle = resolveReveal(user?.prefs, layout);
  const fadeWords = revealStyle === 'modern';
  const autoscroll = user?.prefs?.autoscroll !== false;
  const {
    scrollRef, stick, showJump,
    scrollBottom, pinToBottom, onScroll, onWheel, onTouchMove, jumpDown, resetJump,
    startFollow, stopFollow, followNow, syncPad, smoothPending, gliding
  } = useThreadScroll({ canFollow, autoscroll });
  const animate = revealStyle === 'legacy';
  const revealMs = revealSpeedMs(user?.prefs?.revealMs);
  const finalizeRef = useRef(null);
  const stream = useTurnStream({
    animate,
    batch: fadeWords,
    speedMs: revealMs,
    onRevealComplete: () => finalizeRef.current?.(),
    onFollowStart: startFollow,
    onFollowStop: stopFollow
  });
  const {
    content: dispContent, reasoning: dispReason, segs: dispSegs,
    phase, streaming, queued, streamingRef, queuedRef,
    assistantId: assistantIdRef, modelId: streamModelRef
  } = stream;
  const [threadLoading, setThreadLoading] = useState(false);
  const skelTimer = useRef(null);
  const [threadSwap, setThreadSwap] = useState(false);
  const swapTimer = useRef(null);
  const swapSeq = useRef(0);
  const holdThread = useCallback((waitFor) => {
    clearTimeout(swapTimer.current);
    const seq = ++swapSeq.current;
    setThreadSwap(true);
    const after = (ms) => new Promise(r => { setTimeout(r, ms); });
    const floor = new Promise(r => { swapTimer.current = setTimeout(r, THREAD_SWAP_DELAY); });
    const chunk = waitFor ? Promise.race([Promise.resolve(waitFor).catch(() => null), after(THREAD_SWAP_MAX)]) : null;
    Promise.all([floor, chunk]).then(() => { if (seq === swapSeq.current) setThreadSwap(false); });
  }, []);
  const releaseThread = useCallback(() => {
    swapSeq.current++;
    clearTimeout(swapTimer.current);
    setThreadSwap(false);
  }, []);
  const showMsgSpeed = !!user?.prefs?.msgSpeed;
  const statusDelay = statusDelayEnabled(user?.prefs?.statusDelay);
  const liveCtx = streaming && livePrompt > 0 ? { used: livePrompt + (telemetry?.genTokens || 0), limit: telemetry?.ctx || 0 } : null;
  const [ctxTick, setCtxTick] = useState(0);
  const ctxRevision = messages.length + ':' + (messages[messages.length - 1]?.id || '') + ':' + ctxTick;
  const [planDismissed, setPlanDismissed] = useState(null);
  const settledMsgs = useMemo(() => (streaming ? messages.filter(m => m.id !== assistantIdRef.current) : messages), [messages, streaming]);
  const liveMsg = useMemo(() => (streaming && dispContent ? { id: assistantIdRef.current, role: 'assistant', content: dispContent } : null), [streaming, dispContent]);
  const planRecs = useMemo(() => planRecords(settledMsgs, planDismissed), [settledMsgs, planDismissed]);
  const livePlanRecs = useMemo(() => (liveMsg ? planRecords([liveMsg], planDismissed) : []), [liveMsg, planDismissed]);
  const plans = useMemo(() => groupPlans([...planRecs, ...livePlanRecs]), [planRecs, livePlanRecs]);
  const askKey = incognito ? 'incognito' : activeId;
  const pendingAsk = askKey ? asks[askKey] || null : null;
  const question = useMemo(() => (pendingAsk ? { ...pendingAsk, id: askKey + ':' + pendingAsk.question } : null), [pendingAsk, askKey]);

  const activeIdRef = useRef(null);
  const currentIdRef = useRef(null);
  const bootView = useRef(parseRoute(location.pathname).view);
  const incognitoRef = useRef(false);
  useEffect(() => { incognitoRef.current = incognito; }, [incognito]);
  const { saveDraft, loadDraft, clearDraft, flushDraft } = useDrafts(incognitoRef);
  const refreshSeq = useRef(0);
  useEffect(() => { activeIdRef.current = activeId; }, [activeId]);
  const messagesRef = useRef([]);
  useEffect(() => { messagesRef.current = messages; }, [messages]);
  useEffect(() => {
    const m = models.find(x => x.id === currentId);
    const defs = (m && Array.isArray(m.kwargs)) ? m.kwargs.filter(d => !d.parentId) : [];
    if (!defs.length) return;
    setKwargValues(prev => {
      let changed = false;
      const next = { ...prev };
      for (const d of defs) {
        if (!isRange(d) && !kwargValuesArr(d).length) continue;
        if (kwargAccepts(d, next[d.id])) continue;
        next[d.id] = defaultValueOf(d);
        changed = true;
      }
      return changed ? next : prev;
    });
  }, [currentId, models]);
  const homeSelectionRef = useRef(null);
  useEffect(() => {
    if (!activeId && !incognito) homeSelectionRef.current = { modelId: currentId, extended, kwargValues };
  }, [activeId, incognito, currentId, extended, kwargValues]);
  useEffect(() => {
    const active = computeActiveBg(models, currentId, activeId, messages.length, user?.prefs);
    if (active) { setBgVisible(true); return; }
    const t = setTimeout(() => setBgVisible(false), 650);
    return () => clearTimeout(t);
  }, [models, currentId, activeId, messages.length, user]);
  useEffect(() => { currentIdRef.current = currentId; }, [currentId]);

  useEffect(() => () => {
    stream.stopTimer();
    clearTimeout(skelTimer.current);
    clearTimeout(swapTimer.current);
  }, []);

  useEffect(() => {
    const expired = () => { if (userRef.current) window.location.reload(); };
    window.addEventListener(SESSION_EXPIRED, expired);
    return () => window.removeEventListener(SESSION_EXPIRED, expired);
  }, []);
  useEffect(() => {
    const loadContext = (signedIn) => api.get('/api/auth/context').then(c => {
      setAuthCtx(c);
      document.documentElement.setAttribute('data-font', appFontId(c.appFont));
      if (!signedIn) applyPrefs(null, presetId(c.uiPreset));
      setCustomFavicon(c.appIcon);
    }).catch(() => {});
    api.get('/api/me').then(({ user }) => {
      claimStorage(user.id);
      setUser(user);
      if (user.gate) loadContext(true);
    }).catch(() => {
      setUser(null);
      loadContext(false);
    });
  }, []);
  useEffect(() => {
    const refresh = () => api.get('/api/me').then(({ user }) => setUser(user)).catch(() => {});
    window.addEventListener(ACCOUNT_GATED, refresh);
    return () => window.removeEventListener(ACCOUNT_GATED, refresh);
  }, []);
  useOledGuard(user?.prefs);
  useEffect(() => {
    if (!user) return;
    const preset = presetId(cfg?.uiPreset || authCtx?.uiPreset);
    applyPrefs(user?.prefs, preset);
    const t = user?.prefs?.theme || 'dark';
    if (t === 'system' && window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      const h = () => applyPrefs(user?.prefs, preset);
      mq.addEventListener?.('change', h);
      return () => mq.removeEventListener?.('change', h);
    }
  }, [user, cfg?.uiPreset, authCtx?.uiPreset]);
  useEffect(() => {
    if (!ready) return;
    loadModels(); loadChats(); loadAppConfig(); loadUsage(); connect(); openFromUrl(); loadProjects(); loadFolders();
    const tab = takeSettingsToReopen();
    if (tab) openSettings(tab);
  }, [ready]);
  async function loadProjects() { try { setProjects(await api.get('/api/projects')); } catch {} finally { setProjectsReady(true); } }
  async function loadFolders() { try { setFolders(await api.get('/api/folders')); } catch {} }

  usePopstate(openFromUrl);
  useEffect(() => { syncView(); }, [activeId, incognito]);
  useLayoutEffect(() => {
    if (streaming) followNow();
  }, [streaming, dispContent, dispReason, dispSegs, liveCall, liveCalls, phase, followNow]);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || !stick.current || gliding()) return;
    if (smoothPending()) return;
    if (syncPad(true)) return;
    el.scrollTop = el.scrollHeight;
  }, [activeId, messages, syncPad, smoothPending, gliding]);
  useEffect(() => {
    const down = (e) => { if (scrollRef.current && scrollRef.current.contains(e.target)) selectingRef.current = true; };
    const up = () => { selectingRef.current = false; };
    const selChange = () => {
      let has;
      try {
        const sel = window.getSelection();
        has = !!(sel && !sel.isCollapsed && sel.rangeCount && scrollRef.current && scrollRef.current.contains(sel.getRangeAt(0).commonAncestorContainer));
      } catch { has = false; }
      hasSelectionRef.current = has;
    };
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('pointerup', up, true);
    document.addEventListener('selectionchange', selChange);
    return () => {
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('pointerup', up, true);
      document.removeEventListener('selectionchange', selChange);
    };
  }, []);
  const openCodeFile = useCallback((p) => {
    if (!p || !activeIdRef.current) return;
    setCodePanel(true);
    setArtifactFocus(f => ({ path: p, n: (f?.n || 0) + 1 }));
  }, []);
  const undoFiles = useCallback(async (messageId, changes) => {
    const chatId = activeIdRef.current;
    if (!chatId) return;
    const ok = await askConfirm({
      title: t('Undo the changes from this reply?'),
      message: changes.some(c => c.created)
        ? t('New files are deleted and edited files go back to how they were. Changes made by commands stay.')
        : t('Edited files go back to how they were. Changes made by commands stay.'),
      confirm: t('Undo changes'), danger: true
    });
    if (!ok) return;
    try {
      const r = await api.post('/api/chats/' + chatId + '/messages/' + messageId + '/undo-files');
      if (activeIdRef.current !== chatId) return;
      setFiles(r.files || []);
      setMessages(ms => ms.map(m => (m.id === messageId ? { ...m, filesUndone: true } : m)));
      notify(t('Changes undone'), { kind: 'success' });
    } catch (e) { notify(e?.message || t('Could not undo the changes.'), { kind: 'warn' }); }
  }, []);
  const openChatArtifact = useCallback((p) => {
    if (!activeIdRef.current) return;
    setArtPanel(true);
    if (p) setArtifactFocus(f => ({ path: p, n: (f?.n || 0) + 1 }));
  }, []);
  useEffect(() => {
    const h = (e) => { if (codeModeRef.current) openCodeFile(e.detail?.path); else openChatArtifact(e.detail?.path); };
    window.addEventListener('oq-open-file', h);
    return () => window.removeEventListener('oq-open-file', h);
  }, [openCodeFile, openChatArtifact]);
  useEffect(() => { if (!codeMode && liveFile?.path) setArtPanel(true); }, [codeMode, liveFile?.path]);
  useKeybinds(user, kbHandlers, setChordHint);
  useEffect(() => {
    const m = models.find(x => x.id === currentId);
    if (m && m.webSearchAllowed === false) setWebSearch(false);
    else if (!activeId && m && (m.webSearchAuto || user?.prefs?.webSearchDefault) && cfg.webSearchAvailable) setWebSearch(true);
  }, [currentId, activeId, models, cfg.webSearchAvailable, user?.prefs?.webSearchDefault]);
  function openFromUrl() {
    bootView.current = 'home';
    const r = parseRoute(location.pathname, { admin: can(user, 'admin.panel'), playground: can(user, 'admin.models') });
    if (r.replace) history.replaceState({}, '', r.replace);
    if (r.view === 'home' && location.pathname !== HOME_PATH) history.replaceState({}, '', HOME_PATH + location.hash);
    if (r.view === 'code' && !r.id && location.pathname !== CODE_HOME_PATH) history.replaceState({}, '', CODE_HOME_PATH + location.hash);
    const onProjects = r.view === 'project' || r.view === 'projects';
    const library = LIBRARY_PAGES.includes(r.view);
    if (library || onProjects) alignMode(isCodeView(r.view));
    setNotFound(r.view === 'notfound');
    const overlay = applyHash();
    if (settingsOpen.current && !overlay?.settings) onSettingsClosed();
    setShowAdmin(r.view === 'admin');
    setShowPlayground(r.view === 'playground');
    setDocsTarget(r.view === 'docs' ? parseDocsPath(location.pathname) : null);
    setShowProjects(onProjects);
    setLibPage(library ? r.view : null);
    if (r.view === 'notfound' || library) return;
    if (r.view === 'docs') return;
    if (onProjects) { setProjectOpenId(r.id ?? null); return; }
    if (r.view !== 'home' && r.view !== 'chat' && r.view !== 'code') return;
    const code = r.view === 'code';
    const modeChanged = codeModeRef.current !== code;
    setCodeMode(code);
    codeModeRef.current = code;
    if (r.id) { openChat(r.id, false); return; }
    if (!activeIdRef.current && !modeChanged) return;
    flushDraft();
    setActiveId(null); setMessages([]); resetChatView();
    if (!incognitoRef.current) setInput(loadDraft(code ? 'code' : null));
  }

  async function loadModels() {
    try {
      const m = await api.get('/api/models');
      setModels(m);
      setCurrentId(id => id && m.find(x => x.id === id) ? id : (m.find(x => x.isDefault)?.id || m[0]?.id || null));
    } finally { setModelsReady(true); }
  }
  async function loadChats() { try { setChats(await api.get('/api/chats')); } catch {} finally { setChatsLoaded(true); } }
  async function loadAppConfig() {
    try {
      const c = await api.get('/api/app-config');
      configVersion.current = Math.max(configVersion.current, Number(c.configVersion) || 0);
      applyCfg(c);
    } catch {}
  }

  function syncConfig(version, greeting) {
    if (greeting) { try { window.dispatchEvent(new CustomEvent('oq-hello')); } catch {} }
    const next = newerVersion(configVersion.current, version);
    if (!next) return;
    const first = !configVersion.current;
    configVersion.current = next;
    if (greeting && first) return;
    clearTimeout(configTimer.current);
    configTimer.current = setTimeout(() => {
      loadModels();
      loadAppConfig();
      loadUsage();
      try { window.dispatchEvent(new CustomEvent('oq-config')); } catch {}
    }, syncDelay(can(userRef.current, 'admin.panel')));
  }

  function adminDraft(frame) {
    try { window.dispatchEvent(new CustomEvent('oq-admin-draft', { detail: frame })); } catch {}
    for (const r of draftReloads(frame, TAB_ID)) draftDue.current.add(r);
    if (!draftDue.current.size) return;
    clearTimeout(draftTimer.current);
    draftTimer.current = setTimeout(() => {
      const due = draftDue.current;
      draftDue.current = new Set();
      if (due.has('models')) loadModels();
      if (due.has('config')) loadAppConfig();
      if (due.has('theme')) { try { window.dispatchEvent(new CustomEvent('oq-config')); } catch {} }
    }, DRAFT_SETTLE_MS);
  }
  const [setupDone, setSetupDone] = useState(false);
  const onSetupDone = useCallback(() => {
    setSetupDone(true);
    loadAppConfig();
    loadModels();
  }, []);
  useEffect(() => {
    if (showAdmin) return;
    const appName = cfg.appName || 'open-quill';
    const head = (
      notFound ? t('Page not found')
      : settings ? t('Settings')
      : docModal === 'credits' ? t('Credits')
      : docModal === 'license' ? t('Licensing')
      : docModal === 'privacy' ? t('Privacy & security')
      : docModal === 'changelog' ? t('Changelog')
      : showPlayground ? t('Playground')
      : docsTarget ? t('Docs')
      : showProjects ? (projects.find(p => p.id === projectOpenId)?.name || t('Projects'))
      : libPage === 'artifacts' ? t('Artifacts')
      : libPage === 'scheduled' ? t('Scheduled tasks')
      : libPage === 'chats' ? t('Chats')
      : libPage === 'sessions' ? t('Sessions')
      : incognito ? t('Incognito chat')
      : codeMode ? (activeId ? ((chats.find(c => c.id === activeId)?.title) || t('Untitled session')) : t('New session'))
      : activeId ? ((chats.find(c => c.id === activeId)?.title) || chatShared?.title || t('Untitled chat'))
      : t('New chat')
    );
    document.title = titleWithUnread(codeMode ? `${head} - ${appName} ${t('Code')}` : `${head} - ${appName}`, unreadChats.length);
  }, [activeId, chats, cfg.appName, incognito, notFound, settings, docModal, showAdmin, showPlayground, docsTarget, showProjects, projectOpenId, projects, libPage, codeMode, unreadChats.length, chatShared]);
  function exportAllChats() { window.open('/api/chats/export-all', '_blank'); }
  async function importChats(files) {
    const job = notify(t('Importing chats'), { icon: 'upload', progress: true });
    try {
      const { importFiles } = await import('./lib/transfer/importer.js');
      const r = await importFiles(files, { api, onProgress: (progress) => job.update({ progress }) });
      job.done([
        t('Imported {n} chat(s)', { n: r.imported }),
        r.skipped > 0 && t('{n} already here', { n: r.skipped }),
        r.failed > 0 && t('{n} too large to import', { n: r.failed })
      ].filter(Boolean).join(' · '), { duration: 6000 });
    } catch (e) {
      const known = IMPORT_ERRORS[e.reason];
      job.fail(known ? t(known) : e.message || t('Could not import that file.'));
    }
    loadChats();
    loadFolders();
    loadProjects();
  }
  function applyCfg(c) {
    setCfg(c);
    const list = c.greetings && c.greetings.length ? c.greetings : DEFAULT_CFG.greetings;
    setGreeting(list[Math.floor(Math.random() * list.length)]);
    const preset = presetId(c.uiPreset);
    applyPrefs(userRef.current?.prefs, preset);
    document.documentElement.setAttribute('data-font', appFontId(c.appFont));
    setCustomFavicon(c.appIcon);
  }

  function wsSend(obj) {
    if (socketSend(withClient(obj, getLang()))) return true;
    setChatErrors(prev => ({ ...prev, [activeKey()]: { message: t('Connection lost, reconnecting. Try again in a moment.') } }));
    return false;
  }

  function activeKey() { return incognitoRef.current ? 'incognito' : activeIdRef.current; }
  function dismissError(key) {
    const k = key || activeKey();
    setChatErrors(prev => { if (!(k in prev)) return prev; const n = { ...prev }; delete n[k]; return n; });
  }
  const dismissFailure = useCallback((messageId) => {
    dismissError();
    setMessages(ms => withoutFailure(ms, messageId));
    api.patch('/api/chats/' + activeIdRef.current + '/messages/' + messageId, { failure: null }).catch(() => {});
  }, []);
  const chatError = unsavedError(chatErrors[activeKey()], messages);
  const steer = useCallback((text) => {
    const id = activeKey();
    const body = String(text || '').trim();
    if (!id || !body) return;
    wsSend({ type: 'steer', chatId: id, text: body });
    turnMeta.addSteers(body);
  }, []);

  const wsCtx = {
    activeKey,
    refs: { activeIdRef, currentIdRef, compareRef, nextTurnPending, refreshSeq },
    mirror,
    stream,
    meta: turnMeta,
    tools: liveTools,
    set: {
      files: setFiles, pendingFiles: setPendingFiles, chats: setChats, errors: setChatErrors,
      compacting: setCompacting, hasSummary: setHasSummary,
      ended: setChatEnded, endedReason: setChatEndedReason, canContinue: setCanContinue
    },
    text: { modelError: t('The model returned an error.') },
    actions: {
      notifyContextTrimmed: (limit) => notify(
        t('Context limit reached ({limit} tokens), trimming older messages so the chat can continue', { limit: fmtNumber(limit) }),
        { kind: 'warn', duration: 6000 }),
      finalize: () => finalize(),
      finalizeBackground: (key) => finalizeBackground(key),
      settleStale: (key) => settleStale(key),
      syncView: () => syncView(),
      loadModels: () => loadModels(),
      loadAppConfig: () => loadAppConfig(),
      syncConfig: (version, greeting) => syncConfig(version, greeting),
      adminDraft: (frame) => adminDraft(frame),
      presence: (list) => publishPresence(list),
      waiting: (count, email) => {
        setWaiting(count);
        publishFrame('waiting', { count });
        if (email) notify(t('{email} is waiting for approval', { email }), { icon: 'bell', key: 'waiting', onClick: () => onAdminCb('users') });
        else if (!count) dismissNotice('waiting');
      },
      mcpStatus: (frame) => publishFrame('mcp_status', frame),
      evalJob: (job) => publishFrame('eval_job', job),
      loadBudget: () => loadUsage(),
      usage: (status) => setUsage(status),
      usageChanged: () => setTimeout(loadUsage, Math.round(Math.random() * 1000)),
      refreshAccount: () => setTimeout(() => { api.get('/api/me').then(({ user }) => { setUser(user); loadModels(); }).catch(() => {}); }, Math.round(Math.random() * 1500)),
      setAsk: (chatId, q) => setAsk(chatId, q),
      contextChanged: () => setCtxTick(n => n + 1),
      taskStarted: (m) => notify(t('Running scheduled task "{title}"', { title: m.title || t('New chat') }), { icon: 'clock' }),
      turnFinished: (chatId, failed) => turnFinished(chatId, failed),
      shared: (frame) => sharedChanged(frame)
    }
  };

  function replyNotice(chat, state) {
    const title = chat.title && chat.title !== 'New chat' ? chat.title : '';
    if (state === 'busy') return title ? t('Replying in “{title}”', { title }) : t('Replying in a new chat');
    if (state === 'failed') return title ? t('The reply in “{title}” stopped with an error.', { title }) : t('The reply in a new chat stopped with an error.');
    return title ? t('Reply ready in “{title}”', { title }) : t('Reply ready in a new chat');
  }

  function turnFinished(chatId, failed) {
    const chat = chats.find(c => c.id === chatId);
    if (!chat) return;
    const active = chatId === activeKey();
    if (!active) {
      changeUnread(list => addUnread(list, chatId));
      replyActivity.current.delete(chatId);
      replyFinished.current.add(chatId);
      notify(replyNotice(chat, failed ? 'failed' : 'ready'), {
        key: 'reply:' + chatId, icon: failed ? 'alert' : 'check', kind: failed ? 'error' : 'success',
        progress: null, sticky: false, onClick: () => sbOpenChat(chatId)
      });
    }
    const enabled = user?.prefs?.notifications === true;
    if (!shouldNotify({ enabled, permission: notifyPermission(), hidden: document.hidden, active })) return;
    showNotification(chat.title || t('New chat'), failed ? t('The reply stopped with an error.') : t('The reply is ready.'), chatId, () => sbOpenChat(chatId));
  }

  function handleWs(m) { dispatchWs(m, wsCtx); }

  handleWsRef.current = handleWs;

  function finalize() {
    const key = activeKey();
    const r = peek(key);
    if (!r && !streaming) return;
    const out = stream.commit();
    const id = out.assistantId || (r && r.assistantId) || ('a' + Date.now());
    const mid = out.modelId || (r ? r.model_id : currentIdRef.current);
    const session = key === 'incognito' && r ? { reasoningSegs: r.reasonSegs, sealed: r.sealed, steers: r.steers, limitHit: r.limitHit } : null;
    if (session && r.context) setIncognitoContext(r.context);
    if (r && r.done) dropRec(key);
    setStopping(false);
    if (out.content || out.reasoning) {
      setMessages(ms => ms.some(m => m.id === id)
        ? ms.map(m => (m.id === id ? { ...m, ...session, failure: null, content: out.content, reasoning: out.reasoning || m.reasoning, truncated: !!(r && r.truncated) } : m))
        : [...ms,{ id, role: 'assistant', content: out.content, reasoning: out.reasoning, model_id: mid, truncated: !!(r && r.truncated), ...session }]);
    }
    clearLive();
    if (stick.current && !selectingRef.current && !hasSelectionRef.current) setTimeout(() => scrollBottom(false), 0);
    if (key !== 'incognito') { loadChats(); if (key) refreshMessages(key); }
    startNextTurn();
  }
  finalizeRef.current = finalize;

  function startNextTurn() {
    if (!nextTurnPending.current) return;
    nextTurnPending.current = false;
    const cmp = compareRef.current;
    if (cmp && cmp.chatId === activeIdRef.current) {
      const nextId = cmp.remaining.shift();
      if (nextId && cmp.messageId) {
        setTimeout(() => wsSend({ type: 'regenerate', chatId: cmp.chatId, modelId: nextId, messageId: cmp.messageId, ...genOptsRef.current }), 150);
        return;
      }
      compareRef.current = null;
      notify(t('Model comparison ready, use the version arrows or right-click the response to compare.'), { duration: 6000 });
    }
    const q = queuedListRef.current[0];
    if (!q) return;
    setQueue(l => l.slice(1));
    setTimeout(() => sendRef.current(q.attachments || [], q.text, { fromQueue: true }), 120);
  }

  function finalizeBackground(key) {
    dropRec(key);
    if (key !== 'incognito') loadChats();
  }

  function settleStale(key) {
    dropRec(key);
    if (key === activeIdRef.current) { refreshMessages(key); syncView(); }
    loadChats();
  }

  function syncView() {
    stream.stopTimer();
    resetJump();
    const key = activeKey();
    const r = peek(key);
    if (r && !r.done) {
      refreshSeq.current++;
      stream.restore(r, currentIdRef.current);
      liveTools.restore(r.live, r.liveCalls);
      turnMeta.restore(r);
    } else {
      if (r && r.done) dropRec(key);
      stream.clear();
      clearLive();
    }
  }
  async function refreshMessages(id) {
    const seq = ++refreshSeq.current;
    try {
      const { messages: server } = await api.get('/api/chats/' + id);
      if (seq !== refreshSeq.current) return;
      setMessages(prev => server.map((sm, i) => {
        const pm = prev[i];
        return { ...sm, _k: (pm && pm.role === sm.role) ? (pm._k || pm.id) : sm.id };
      }));
      cacheChat(id, { messages: server });
    } catch {}
  }
  const selectBranch = useCallback(async (siblingId) => {
    if (streaming || !activeId || !siblingId) return;
    try { await api.post('/api/chats/' + activeId + '/branch', { messageId: siblingId }); await refreshMessages(activeId); setTimeout(() => scrollBottom(false), 20); } catch {}
  }, [streaming, activeId]);
  useEffect(() => {
    const id = activeIdRef.current;
    if (id && !incognito && chatCache.current.has(id)) cacheChat(id, { messages });
  }, [messages]);
  const limited = limitReached(usage);
  useEffect(() => {
    if (streaming || queued || !models.length) return;
    if (limited) {
      const next = usage.fallback && modelById.get(usage.fallback);
      if (!next || !isPriced(modelById.get(currentId))) return;
      beforeLimit.current = { from: currentId, to: next.id };
      setCurrentId(next.id);
      notify(t('Usage limit reached. Using {name} until it resets.', { name: next.displayName }), { kind: 'warn', key: 'usage-limit', onClick: () => openSettings('usage') });
      return;
    }
    const was = beforeLimit.current;
    beforeLimit.current = null;
    if (!was || currentId !== was.to || !modelById.has(was.from)) return;
    setCurrentId(was.from);
    notify(t('Your usage has reset. Back to {name}.', { name: modelById.get(was.from).displayName }), { kind: 'success', key: 'usage-limit' });
  }, [limited, usage?.fallback, streaming, queued, currentId, modelById]);
  const wasIncognito = useRef(false);
  useEffect(() => {
    if (wasIncognito.current && !incognito) {
      socketSend({ type: 'stop', chatId: 'incognito' });
      dropRec('incognito');
      setAsk('incognito', null);
      dismissError('incognito');
      setIncognitoContext(null);
      if (heldFiles.current.size) api.del('/api/held', { urls: [...heldFiles.current] }).catch(() => {});
      heldFiles.current.clear();
    }
    wasIncognito.current = incognito;
  }, [incognito]);
  const forkChat = useCallback(async (messageId) => {
    if (streaming || !activeId) return;
    try {
      const r = await api.post('/api/chats/' + activeId + '/fork', { messageId });
      await loadChats();
      if (r?.id) { openChat(r.id); notify(t('Forked into a new chat'), { icon: 'fork' }); }
    } catch {}
  }, [streaming, activeId]);
  const togglePin = useCallback((messageId, pinned) => {
    if (!activeId) return;
    setMessages(ms => ms.map(m => m.id === messageId ? { ...m, pinned } : m));
    api.patch('/api/chats/' + activeId + '/messages/' + messageId, { pinned }).catch(() => {
      setMessages(ms => ms.map(m => m.id === messageId ? { ...m, pinned: !pinned } : m));
      warn();
    });
    notify(pinned ? t('Message pinned, kept in context') : t('Message unpinned'), { icon: 'pin' });
  }, [activeId]);
  const togglePinFile = useCallback(async (att) => {
    if (!activeId || !att?.url) return;
    const isPinned = chatPins.some(p => p.url === att.url);
    try {
      const r = isPinned
        ? await api.del('/api/chats/' + activeId + '/pins', { url: att.url })
        : await api.post('/api/chats/' + activeId + '/pins', { name: att.name, url: att.url, type: att.type || '' });
      setChatPins(r.pins || []);
      notify(isPinned ? t('File unpinned from chat') : t('File pinned, kept in context'), { icon: 'pin' });
    } catch { warn(); }
  }, [activeId, chatPins]);
  function jumpToMessage(id, opts) {
    stick.current = false;
    requestAnimationFrame(() => {
      const el = document.querySelector('[data-mid="' + id + '"]');
      if (!el) return;
      el.scrollIntoView({ behavior: opts?.instant ? 'auto' : 'smooth', block: 'center' });
      if (opts?.flash === false) return;
      el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
      setTimeout(() => el.classList.remove('flash'), 1600);
    });
  }
  const railJump = useCallback((id) => { setKbFocus(id); jumpToMessage(id, { flash: false }); }, []);
  const outlineJump = useCallback((entry) => {
    const esc = (s) => (window.CSS && CSS.escape ? CSS.escape(s) : s);
    const host = document.querySelector('[data-mid="' + esc(entry.mid) + '"]');
    if (!host) return;
    const heads = host.querySelectorAll('h1,h2,h3,h4,h5,h6');
    const target = heads[entry.li] || host;
    stick.current = false;
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    target.classList.remove('head-flash'); void target.offsetWidth; target.classList.add('head-flash');
    setTimeout(() => target.classList.remove('head-flash'), 1400);
  }, [stick]);
  async function copyConversation() {
    const text = messages.filter(m => m.role === 'user' || m.role === 'assistant')
      .map(m => (m.role === 'user' ? t('You') : t('Assistant')) + ':\n' + plainContent(m.content)).join('\n\n');
    if (await copyText(text)) notify(t('Conversation copied'), { icon: 'copy' });
  }
  function renameChat(title) {
    const id = activeId;
    const before = chats.find(c => c.id === id)?.title;
    if (!id || !title || title === before) return;
    const setTitle = (v) => setChats(cs => cs.map(c => c.id === id ? { ...c, title: v } : c));
    setTitle(title);
    api.patch('/api/chats/' + id, { title }).catch(() => { setTitle(before); warn(); });
  }

  function stepFocus(delta) {
    const list = messagesRef.current;
    if (!list.length) return false;
    const at = list.findIndex(m => m.id === kbFocusRef.current);
    const next = at < 0 ? (delta > 0 ? 0 : list.length - 1) : Math.max(0, Math.min(list.length - 1, at + delta));
    const target = list[next];
    if (!target) return false;
    setKbFocus(target.id);
    jumpToMessage(target.id, { flash: false });
    return true;
  }

  function dismissPlan() {
    const ref = latestPlanRef(liveMsg ? [...settledMsgs, liveMsg] : settledMsgs);
    if (!ref) return;
    setPlanDismissed(ref);
    const key = activeKey();
    if (!key || key === 'incognito') return;
    const cached = chatCache.current.get(key);
    if (cached?.chat) cacheChat(key, { chat: { ...cached.chat, planDismissed: ref } });
    api.post('/api/chats/' + key + '/plan/dismiss', { messageId: ref.msg, n: ref.n }).catch(() => {});
  }

  function toggleConnector(id) {
    const next = chatMcpOff.includes(id) ? chatMcpOff.filter(x => x !== id) : [...chatMcpOff, id];
    setChatMcpOff(next);
    const key = activeKey();
    if (!key || key === 'incognito') return;
    const cached = chatCache.current.get(key);
    if (cached?.chat) cacheChat(key, { chat: { ...cached.chat, mcpOff: next } });
    api.patch('/api/chats/' + key, { mcpOff: next }).catch(() => warn());
  }

  function shareChat(c) {
    setShareTarget({ type: 'chat', id: c.id, title: c.title });
  }
  async function copySharedChat() {
    if (!activeId || copying) return;
    setCopying(true);
    try {
      const r = await api.post('/api/chats/' + activeId + '/copy');
      await loadChats();
      openChat(r.id);
      notify(t('Copied into your chats'), { kind: 'success' });
    } catch (e) {
      notify(e.message, { kind: 'error' });
    } finally {
      setCopying(false);
    }
  }
  function sharedChanged(frame) {
    loadProjects();
    loadSkills();
    setSharedTick(n => n + 1);
    if (frame.resource !== 'chat' || frame.id !== activeIdRef.current || !chatShared) return;
    chatCache.current.delete(frame.id);
    api.get('/api/chats/' + frame.id).catch(() => {
      notify(t('This chat is no longer shared with you.'), { kind: 'warn' });
      newChat();
    });
  }

  function resetChatView() {
    setChatShared(null);
    setPlanDismissed(null);
    setChatMcpOff([]);
    setFiles([]); setPendingFiles({}); setHasSummary(false);
    clearLive(); setArtifactFocus(null); setArtPanel(false);
    turnMeta.reset();
  }

  const openSeq = useRef(0);
  function applyChatMeta(chat) {
    setCurrentProject(chat.projectId ? (projects.find(p => p.id === chat.projectId) || { id: chat.projectId, name: 'Project' }) : null);
    if (chat.mode) {
      const code = chat.mode === 'code';
      setCodeMode(code);
      codeModeRef.current = code;
      const want = code ? pathForCode(chat.id) : pathForChat(chat.id);
      if (chat.id && chat.id === activeIdRef.current && location.pathname !== want) history.replaceState({}, '', want);
    }
    setWebSearch(false);
    setHasSummary(!!chat.hasSummary);
    setChatEnded(!!chat.ended);
    setChatEndedReason(chat.endedReason || '');
    setChatShared(chat.access && chat.access !== 'owner' ? { owner: chat.owner || '', title: chat.title || '' } : null);
    setChatGenParams(chat.genParams || null);
    setChatSysOverride(chat.systemOverride || '');
    setChatPins(Array.isArray(chat.pinnedFiles) ? chat.pinnedFiles : []);
    setPlanDismissed(chat.planDismissed || null);
    setChatMcpOff(Array.isArray(chat.mcpOff) ? chat.mcpOff : []);
  }
  function resolveLastModel(lastA) {
    if (modelsRef.current.find(mm => mm.id === lastA.model_id)) {
      setCurrentId(lastA.model_id);
      setExtended(!!lastA.extended);
      if (lastA.kwargValues && typeof lastA.kwargValues === 'object') setKwargValues(prev => ({ ...prev, ...lastA.kwargValues }));
      else if (lastA.reasoningEffort) setReasoningEffort(lastA.reasoningEffort);
      setChatRemovedModel(null);
    } else {
      setChatRemovedModel({ id: lastA.model_id, name: lastA.model_name || t('The original model') });
    }
  }
  function applyLastModel(msgs) {
    const lastA = [...msgs].reverse().find(mm => mm.role === 'assistant' && mm.model_id);
    if (!lastA) { pendingModelCheck.current = null; setChatRemovedModel(null); return; }
    if (!modelsLoadedRef.current) { pendingModelCheck.current = lastA; setChatRemovedModel(null); return; }
    pendingModelCheck.current = null;
    resolveLastModel(lastA);
  }
  function armSkeleton(on, onDelay) {
    clearTimeout(skelTimer.current);
    if (!on) { setThreadLoading(false); return; }
    skelTimer.current = setTimeout(() => { if (onDelay) onDelay(); setThreadLoading(true); }, SKELETON_DELAY);
  }
  function mathReady(msgs) {
    if (katexPlugin()) return null;
    return (msgs || []).some(m => hasMath(m.content)) ? ensureKatex() : null;
  }
  async function openChat(id, push = true) {
    pickChatFolder(null);
    setMobileDrawer(false);
    if (incognito) setIncognito(false);
    setShowProjects(false);
    if (id !== activeIdRef.current) { clearLive(); setArtifactFocus(null); setArtPanel(false); turnMeta.reset(); }
    const known = chats.find(c => c.id === id);
    const isCode = known ? known.mode === 'code' : codeModeRef.current;
    setCodeMode(isCode);
    codeModeRef.current = isCode;
    setActiveId(id);
    const seq = ++openSeq.current;
    const cached = chatCache.current.get(id);
    const swapping = id !== activeIdRef.current;
    if (cached) {
      if (swapping) holdThread(mathReady(cached.messages));
      setMessages(cached.messages || []);
      applyChatMeta(cached.chat || {});
      applyLastModel(cached.messages || []);
      setFiles(cached.files || []);
      setPendingFiles({});
      armSkeleton(false);
    } else {
      setPendingFiles({});
      armSkeleton(true, () => {
        if (seq === openSeq.current && activeIdRef.current === id) { setMessages([]); setFiles([]); }
      });
    }
    setCtlOpen(false);
    setCanContinue(false); setQueue([]);
    flushDraft();
    setInput(loadDraft(id));
    const path = isCode ? pathForCode(id) : pathForChat(id);
    if (push) history.pushState({}, '', path);
    else history.replaceState({}, '', path);
    if (cached) pinToBottom(false, 30);
    try {
      const { chat, messages } = await api.get('/api/chats/' + id);
      if (seq !== openSeq.current || activeIdRef.current !== id) { cacheChat(id, { chat, messages }); return; }
      armSkeleton(false);
      refreshSeq.current++;
      if (!cached) holdThread(mathReady(messages));
      setMessages(prev => (cached && prev.length === messages.length)
        ? messages.map((sm, i) => { const pm = prev[i]; return { ...sm, _k: (pm && pm.role === sm.role) ? (pm._k || pm.id) : sm.id }; })
        : messages);
      applyChatMeta(chat);
      applyLastModel(messages);
      cacheChat(id, { chat, messages });
      if (!cached) pinToBottom(false, 30);
      try { const f = await api.get('/api/chats/' + id + (isCode ? '/files' : '/artifacts')); if (seq !== openSeq.current || activeIdRef.current !== id) { cacheChat(id, { files: f.files || [] }); return; } setFiles(f.files || []); cacheChat(id, { files: f.files || [] }); }
      catch { if (seq === openSeq.current && activeIdRef.current === id && !cached) setFiles([]); }
    } catch { if (seq === openSeq.current) { armSkeleton(false); releaseThread(); if (!cached) { setActiveId(null); setMessages([]); history.replaceState({}, '', homePath(codeModeRef.current)); } } }
  }
  function newChat(fromPop, folderId) {
    const open = chats.find(c => c.id === activeIdRef.current);
    if (folderId !== undefined) pickChatFolder(folderId);
    else if (fromPop === true) pickChatFolder(null);
    else if (open) pickChatFolder(open.folderId || null);
    setMobileDrawer(false);
    if (incognito) setIncognito(false);
    setShowProjects(false);
    setCurrentProject(null);
    armSkeleton(false);
    releaseThread();
    setActiveId(null); setMessages([]); setInput('');
    resetChatView();
    setChatEnded(false); setChatEndedReason('');
    setChatRemovedModel(null);
    setCanContinue(false); setQueue([]);
    setChatGenParams(null); setChatSysOverride('');
    flushDraft();
    setInput(loadDraft(codeModeRef.current ? 'code' : null));
    const restored = homeSelectionRef.current;
    const targetId = (restored && restored.modelId && models.find(m => m.id === restored.modelId)) ? restored.modelId : currentId;
    if (restored) {
      if (targetId !== currentId) setCurrentId(targetId);
      setExtended(!!restored.extended);
      setKwargValues(restored.kwargValues || {});
    }
    const m = models.find(m => m.id === targetId);
    setWebSearch(!!cfg.webSearchAvailable && m?.webSearchAllowed !== false && (!!m?.webSearchAuto || user?.prefs?.webSearchDefault === true));
    setFocusTick(t => t + 1);
    if (fromPop !== true) history.pushState({}, '', homePath(codeModeRef.current));
  }
  function alignMode(code) {
    if (code === codeModeRef.current) return;
    setCodeMode(code);
    codeModeRef.current = code;
    setCtlOpen(false);
    setCallOpen(false);
    newChat(true);
  }
  function switchMode(mode) {
    const code = mode === 'code';
    if (code === codeModeRef.current && !activeIdRef.current) return;
    modeViews.current[codeModeRef.current ? 'code' : 'chat'] = { path: location.pathname };
    setLibPage(null); setDocsTarget(null);
    setCodeMode(code);
    codeModeRef.current = code;
    setCtlOpen(false);
    setCallOpen(false);
    const view = modeViews.current[mode];
    const home = !view || view.path === HOME_PATH || view.path === CODE_HOME_PATH;
    newChat(true);
    if (home) history.pushState({}, '', homePath(code));
    else { history.pushState({}, '', view.path); openFromUrl(); }
  }
  function toggleIncognito() {
    if (streaming || queued || codeModeRef.current) return;
    if (incognito) {
      incognitoRef.current = false;
      newChat(true);
    } else {
      newChat(true);
      incognitoRef.current = true;
      setInput('');
      setIncognito(true);
      if (location.pathname !== HOME_PATH) history.pushState({}, '', HOME_PATH);
    }
  }
  async function deleteChat(id) {
    try { await api.del('/api/chats/' + id); }
    catch { warn(t('Could not delete that chat.')); return; }
    chatCache.current.delete(id);
    setChats(cs => cs.filter(c => c.id !== id));
    if (id === activeId) newChat(false, null);
  }
  async function confirmDeleteChat(id) {
    const ok = await askConfirm({ title: t('Delete this session?'), message: t('Its conversation and every file in its workspace are deleted. This cannot be undone.'), confirm: t('Delete'), danger: true });
    if (ok) deleteChat(id);
  }
  const deleteMessage = useCallback(async (messageId) => {
    const id = activeIdRef.current;
    if ((!id && !incognitoRef.current) || streamingRef.current || queuedRef.current) return;
    setMessages(ms => ms.filter(m => m.id !== messageId));
    if (incognitoRef.current) return;
    try { await api.del('/api/chats/' + id + '/messages/' + messageId); await refreshMessages(id); }
    catch { refreshMessages(id); warn(); }
  }, []);
  function toggleStar(id) {
    const cur = chats.find(c => c.id === id);
    const next = !cur?.starred;
    const setStarred = (v) => setChats(cs => cs.map(c => c.id === id ? { ...c, starred: v } : c));
    setStarred(next);
    api.patch('/api/chats/' + id, { starred: next }).catch(() => { setStarred(!next); warn(); });
  }

  function toggleArchive(id) {
    const next = !chats.find(c => c.id === id)?.archived;
    const setArchived = (v) => setChats(cs => cs.map(c => c.id === id ? { ...c, archived: v } : c));
    setArchived(next);
    api.patch('/api/chats/' + id, { archived: next })
      .then(() => notify(next ? t('Chat archived. Find it under All chats.') : t('Chat restored to the sidebar.')))
      .catch(() => { setArchived(!next); warn(); });
  }

  function setChatTags(id, tags) {
    const prev = chats.find(c => c.id === id)?.tags || [];
    const setTags = (v) => setChats(cs => cs.map(c => c.id === id ? { ...c, tags: v } : c));
    setTags(tags);
    api.patch('/api/chats/' + id, { tags }).catch(() => { setTags(prev); warn(); });
  }

  function moveChatToProject(chatId, projectId) {
    const prev = chats.find(c => c.id === chatId)?.projectId ?? null;
    const target = projectId || null;
    if (prev === target) return;
    setChats(cs => cs.map(c => c.id === chatId ? { ...c, projectId: target } : c));
    api.patch('/api/chats/' + chatId, { projectId: target || '' })
      .then(() => loadProjects())
      .catch(() => { setChats(cs => cs.map(c => c.id === chatId ? { ...c, projectId: prev } : c)); warn(); });
  }

  async function createFolder() {
    try {
      const f = await api.post('/api/folders', { name: t('New folder') });
      setFolders(fs => [...fs, f]);
      return f;
    } catch { warn(t('Could not create the folder.')); return null; }
  }
  function renameFolder(id, name) {
    const prev = folders.find(f => f.id === id)?.name;
    const next = name.trim();
    if (!next || next === prev) return;
    setFolders(fs => fs.map(f => f.id === id ? { ...f, name: next } : f));
    api.patch('/api/folders/' + id, { name: next })
      .catch(() => { setFolders(fs => fs.map(f => f.id === id ? { ...f, name: prev } : f)); warn(); });
  }
  async function deleteFolder(id) {
    const ok = await askConfirm({ title: t('Delete this folder?'), message: t('The chats inside are kept and go back to your chat list.'), confirm: t('Delete'), danger: true });
    if (!ok) return;
    try { await api.del('/api/folders/' + id); }
    catch { warn(t('Could not delete that folder.')); return; }
    setFolders(fs => fs.filter(f => f.id !== id));
    setChats(cs => cs.map(c => c.folderId === id ? { ...c, folderId: null } : c));
    if (newChatFolderRef.current === id) pickChatFolder(null);
  }
  function reorderFolders(ids) {
    setFolders(fs => ids.map(id => fs.find(f => f.id === id)).filter(Boolean));
    api.put('/api/folders/order', { ids }).catch(() => { loadFolders(); warn(); });
  }
  function moveChatToFolder(chatId, folderId) {
    const prev = chats.find(c => c.id === chatId)?.folderId ?? null;
    const target = folderId || null;
    if (prev === target) return;
    setChats(cs => cs.map(c => c.id === chatId ? { ...c, folderId: target } : c));
    api.patch('/api/chats/' + chatId, { folderId: target || '' })
      .catch(() => { setChats(cs => cs.map(c => c.id === chatId ? { ...c, folderId: prev } : c)); warn(); });
  }
  function clearChatFolder() {
    if (activeId) moveChatToFolder(activeId, null);
    else pickChatFolder(null);
  }

  function answerQuestion(answer) {
    const chatId = activeKey();
    if (!chatId || !asks[chatId]) return false;
    const skip = answer == null;
    if (!skip && !String(answer).trim()) return false;
    if (!wsSend(skip ? { type: 'answer', chatId, skip: true } : { type: 'answer', chatId, text: String(answer).trim() })) return false;
    setAsk(chatId, null);
    return true;
  }

  async function send(attachments = [], overrideText, opts = {}) {
    if (overrideText == null && pendingAsk && answerQuestion(input)) { setInput(''); clearDraft(activeId); return; }
    if ((streaming || queued) && !opts.fromQueue) return;
    if (safetyChecking) return;
    if (safetyFlagged) return;
    const text = (overrideText != null ? overrideText : input).trim();
    if ((!text && attachments.length === 0) || !currentId) return;

    dismissError();
    setCanContinue(false);
    if (compareIds.length && !opts.call && !incognito) {
      compareRef.current = { chatId: null, remaining: [...compareIds], messageId: null };
      setCompareIds([]);
    }

    if (cfg.safetyCheckEnabled && text) {
      setSafetyChecking(true);
      let allowed = true;
      let reason = '';
      try {
        const r = await api.post('/api/safety-check', { text, modelId: currentId });
        allowed = r?.allowed !== false;
        reason = typeof r?.reason === 'string' ? r.reason.trim() : '';
      } catch {}
      setSafetyChecking(false);
      if (!allowed) { setSafetyReason(reason); setSafetyFlagged(true); return; }
    }

    if (incognito) {
      const message = { id: 'u' + Date.now(), role: 'user', content: text, attachments };
      if (!sendIncognito([...messages, message], { call: !!opts.call })) return;
      setMessages(ms => [...ms, { ...message, _enter: true }]);
      setInput('');
      pinToBottom(true, 20);
      return;
    }

    const code = codeModeRef.current;
    let chatId = activeIdRef.current;
    if (!chatId) {
      let c;
      const intoFolder = !code && newChatFolderRef.current;
      try { c = await api.post('/api/chats', code ? { mode: 'code' } : (intoFolder ? { folderId: intoFolder } : undefined)); }
      catch { warn(code ? t('Could not start a new session.') : t('Could not start a new chat.')); return; }
      chatId = c.id; setActiveId(chatId); activeIdRef.current = chatId;
      pickChatFolder(null);
      setChats(cs => [{ id: c.id, title: 'New chat', updated_at: c.updated_at, starred: false, mode: c.mode || 'chat', folderId: c.folderId || null }, ...cs]);
      history.pushState({}, '', code ? pathForCode(chatId) : pathForChat(chatId));
      if (code) { clearDraft('code'); setFiles([]); }
      if ((chatGenParams && Object.keys(chatGenParams).length) || (chatSysOverride && chatSysOverride.trim())) {
        try { await api.patch('/api/chats/' + chatId, { genParams: chatGenParams || {}, systemOverride: chatSysOverride || '' }); } catch {}
      }
      if (chatMcpOff.length) {
        try { await api.patch('/api/chats/' + chatId, { mcpOff: chatMcpOff }); } catch {}
      }
    }
    if (compareRef.current && !compareRef.current.chatId) compareRef.current.chatId = chatId;
    clearDraft(activeId);
    if (!wsSend({ type: 'chat', chatId, modelId: currentId, extended, reasoningEffort, kwargValues, content: text, attachments, webSearch, plan: code && (opts.plan ?? planMode), call: !!opts.call, styleId })) return;
    queueRec(chatId, currentId);
    setMessages(ms => [...ms, { id: 'u' + Date.now(), role: 'user', content: text, attachments, _enter: true }]);
    if (!opts.call) setInput('');
    pinToBottom(true, 20);
  }

  async function startProjectChat(project, rawText, attachments = []) {
    if (!currentId) return;
    const text = (rawText || '').trim();
    if (!text && attachments.length === 0) return;
    let c;
    try { c = await api.post('/api/chats', { projectId: project.id }); }
    catch { warn(t('Could not start a new chat.')); return; }
    setChats(cs => [{ id: c.id, title: 'New chat', updated_at: c.updated_at, starred: false, projectId: project.id }, ...cs]);
    setShowProjects(false); setProjectOpenId(null);
    setCurrentProject(project);
    setActiveId(c.id); setMessages([]); setInput('');
    resetChatView();
    history.pushState({}, '', pathForChat(c.id));
    if (!wsSend({ type: 'chat', chatId: c.id, modelId: currentId, extended, reasoningEffort, kwargValues, content: text, attachments, webSearch, styleId })) return;
    queueRec(c.id, currentId);
    setMessages([{ id: 'u' + Date.now(), role: 'user', content: text, attachments, _enter: true }]);
    pinToBottom(true, 20);
  }
  useEffect(() => {
    if (!currentProject || !projects.length) return;
    const full = projects.find(p => p.id === currentProject.id);
    if (full && full.name !== currentProject.name) setCurrentProject(full);
  }, [projects, currentProject]);

  function openProjectChat(chatId, project) {
    setShowProjects(false); setProjectOpenId(null);
    if (project) setCurrentProject(project);
    openChat(chatId);
  }
  function clearChatProject() {
    if (!activeId || !currentProject) { setCurrentProject(null); return; }
    const pid = currentProject.id;
    const project = currentProject;
    const id = activeId;
    setCurrentProject(null);
    setChats(cs => cs.map(c => c.id === id ? { ...c, projectId: null } : c));
    setProjects(ps => ps.map(p => p.id === pid ? { ...p, chatCount: Math.max(0, (p.chatCount || 1) - 1) } : p));
    api.patch('/api/chats/' + id, { projectId: '' }).catch(() => {
      setCurrentProject(project);
      setChats(cs => cs.map(c => c.id === id ? { ...c, projectId: pid } : c));
      setProjects(ps => ps.map(p => p.id === pid ? { ...p, chatCount: (p.chatCount || 0) + 1 } : p));
      warn();
    });
  }
  function openProjects(id = null) {
    setMobileDrawer(false);
    alignMode(false);
    setLibPage(null); setDocsTarget(null);
    setProjectOpenId(id);
    setShowProjects(true);
    history.pushState({}, '', pathForProject(id));
  }

  function sendIncognito(list, extra) {
    const turns = list
      .filter(m => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .map(m => ({ role: m.role, content: m.content, truncated: !!m.truncated, attachments: m.attachments, sealed: m.sealed }));
    const sent = wsSend({ type: 'incognito', modelId: currentId, ...genOptsRef.current, params: chatGenParams, systemOverride: chatSysOverride, mcpOff: chatMcpOff, messages: turns, ...extra });
    if (!sent) return false;
    for (const m of turns) for (const a of m.attachments || []) heldFiles.current.add(a.url);
    queueRec('incognito', currentId);
    return true;
  }

  const regenerate = useCallback((messageId) => {
    if (streaming || !currentId || (!activeId && !incognito)) return;
    dismissError();
    const rewind = (ms) => {
      const idx = ms.findIndex(m => m.id === messageId);
      if (idx === -1) return ms;
      const kept = ms.slice(0, ms[idx].role === 'user' ? idx + 1 : idx);
      return withoutFailure(kept, kept.at(-1)?.id);
    };
    if (incognito) {
      if (!sendIncognito(rewind(messagesRef.current))) return;
    } else {
      if (!wsSend({ type: 'regenerate', chatId: activeId, modelId: currentId, messageId, ...genOptsRef.current })) return;
      queueRec(activeId, currentId);
    }
    setMessages(rewind);
    resetJump();
  }, [streaming, activeId, currentId, incognito, chatGenParams, chatSysOverride, chatMcpOff]);

  useEffect(() => {
    msgActions.current.regenerate = regenerate;
    msgActions.current.fork = forkChat;
  }, [regenerate, forkChat]);

  const editMessage = useCallback((messageId, newContent) => {
    if (streaming || !currentId || (!activeId && !incognito)) return;
    const revise = (ms) => { const idx = ms.findIndex(m => m.id === messageId); if (idx === -1) return ms; const copy = ms.slice(0, idx + 1); copy[idx] = { ...copy[idx], content: newContent, failure: null }; return copy; };
    const revised = revise(messagesRef.current);
    setMessages(revise);
    pinToBottom(true, 20);
    if (incognito) { sendIncognito(revised); return; }
    if (!wsSend({ type: 'edit', chatId: activeId, modelId: currentId, messageId, content: newContent, ...genOptsRef.current })) return;
    queueRec(activeId, currentId);
  }, [streaming, activeId, currentId, incognito, chatGenParams, chatSysOverride, chatMcpOff]);

  const editAssistantMessage = useCallback(async (messageId, newContent) => {
    if (streaming) return;
    if (incognito) { setMessages(ms => ms.map(m => (m.id === messageId ? { ...m, content: newContent } : m))); return; }
    if (!activeId) return;
    let before = null;
    setMessages(ms => ms.map(m => {
      if (m.id !== messageId) return m;
      before = m.content;
      return { ...m, content: newContent };
    }));
    try {
      await api.patch('/api/chats/' + activeId + '/messages/' + messageId, { content: newContent });
    } catch {
      if (before !== null) setMessages(ms => ms.map(m => m.id === messageId ? { ...m, content: before } : m));
      notify(t('Could not save these changes.'));
    }
  }, [streaming, activeId, incognito]);

  function stop() { socketSend({ type: 'stop', chatId: activeKey() }); stream.setQueued(false); setStopping(true); }
  const continueReply = useCallback((messageId) => resumeRef.current(messageId), []);
  function resumeReply(messageId) {
    const key = activeKey();
    const busy = peek(key);
    if (streaming || queued || !currentId || (busy && !busy.done)) return;
    const idx = messages.findIndex(m => m.id === messageId);
    if (idx === -1 || messages[idx].role !== 'assistant') return;
    dismissError();
    setCanContinue(false);
    if (incognito) {
      if (!sendIncognito(messages.slice(0, idx + 1), { resume: true, messageId, limitHit: !!messages[idx].limitHit })) return;
    } else {
      if (!wsSend({ type: 'continue', chatId: activeId, modelId: currentId, messageId, ...genOptsRef.current })) return;
      queueRec(key, currentId);
    }
    pinToBottom(true, 20);
  }
  const stopChat = useCallback((chatId) => {
    if (!chatId) return;
    if (chatId === activeKey()) { stop(); return; }
    wsSend({ type: 'stop', chatId });
  }, []);
  async function logout() {
    try { await api.post('/api/auth/logout'); }
    catch { warn(t('Could not sign out.')); return; }
    clearPrivateStorage();
    location.href = '/';
  }
  function updatePref(key, value) {
    const before = user?.prefs || {};
    const prefs = { ...before, [key]: value };
    setUser(u => ({ ...u, prefs }));
    api.patch('/api/me', { prefs }).catch(() => { setUser(u => ({ ...u, prefs: before })); warn(); });
  }

  if (user === undefined) return <div style={{ height: '100%', background: 'var(--bg)' }} />;
  if (!user) return <Login cfg={authCtx} onLogin={(u) => setUser(u)} />;
  if (user.gate === 'mfa') return <MfaRequired user={user} cfg={authCtx} onUser={setUser} />;
  if (user.gate) return <Pending user={user} cfg={authCtx} onUser={setUser} />;

  const model = modelById.get(currentId);
  const activeChat = activeId ? chats.find(c => c.id === activeId) : null;
  const activeProject = activeChat?.projectId ? projects.find(p => p.id === activeChat.projectId) : null;
  const composerFolder = !codeMode && !incognito ? folders.find(f => f.id === (activeChat ? activeChat.folderId : newChatFolder)) || null : null;
  const webSearchAvailable = !!cfg.webSearchAvailable && (model ? model.webSearchAllowed !== false : true);
  const webSearchOn = webSearchAvailable && webSearch;
  const booting = bootView.current !== 'home';
  const empty = !activeId && messages.length === 0 && !callOpen && !booting;
  const bgInChat = user?.prefs?.modelBgInChat !== false;
  const modelHasBg = !!(model?.bgEnabled && model?.bgImage);
  const activeBg = computeActiveBg(models, currentId, activeId, messages.length, user?.prefs);
  sendRef.current = send;
  resumeRef.current = resumeReply;
  genOptsRef.current = { extended, reasoningEffort, kwargValues, webSearch, plan: codeMode && planMode, styleId };

  const composerProps = {
    placeholder: activeId || (incognito && messages.length > 0) ? t('Write a message...') : undefined,
    draftId: incognito ? undefined : activeId,
    projects,
    onSetProject: activeId ? (p) => moveChatToProject(activeId, p.id) : null,
    value: input, onChange: (v) => { if (safetyFlagged) { setSafetyFlagged(false); setSafetyReason(''); } setInput(v); saveDraft(activeId, v); }, onSend: send, onStop: stop, streaming: (streaming || queued) && !pendingAsk, stopping,
    queueCount: queuedList.length,
    onQueue: (t, atts) => setQueue(l => [...l, { id: 'q' + Date.now() + Math.random().toString(36).slice(2, 7), text: t, attachments: atts || [] }]),
    onSteer: steer, canSteer: streaming && !!(activeId || incognito) && user?.prefs?.steering === true,
    compareIds: incognito ? [] : compareIds, onSetCompare: incognito ? undefined : setCompareIds,
    safetyFlagged, safetyChecking, safetyReason, safetyVerbose: !!cfg.safetyCheckVerbose,
    styles: user?.styles || [], styleId, onSelectStyle: setStyleId, onSaveStyles: saveStyles,
    conversationEnded: chatEnded, endedReason: chatEndedReason,
    removedModel: activeId ? chatRemovedModel : null,
    skills, onToggleSkill: toggleSkill, onManageSkills: (mode) => openSettings('skills', { browse: mode === 'browse' }),
    onManageConnectors: () => openSettings('mcp'), connectors, connectorsOff: chatMcpOff, onToggleConnector: toggleConnector, attachCombo: comboLabel(resolveKeybinds(user?.prefs).attachFiles),
    models, modelsReady, currentId, onSelect: pickModel, extended, onToggleExtended: () => setExtended(e => !e),
    reasoningEffort, onSetEffort: setReasoningEffort, kwargValues, onSetKwarg: setKwarg,
    visionSupported: !!model?.hasVision, canUseUnavailable: can(user, 'models.unavailable'), advanced: can(user, 'chats.advanced'), onUsage: onUsageCb,
    modelHasBg, bgInChat, onToggleBgInChat: () => updatePref('modelBgInChat', !bgInChat),
    webSearch: webSearchOn, webSearchAvailable, onToggleWebSearch: () => { if (webSearchAvailable) setWebSearch(s => !s); },
    project: currentProject, onClearProject: clearChatProject, onOpenProject: openProjects,
    folder: composerFolder, onClearFolder: clearChatFolder,
    onNewChat: () => newChat(), onShortcuts: () => setShowShortcuts(true),
    incognito, onToggleIncognito: streaming || queued ? null : () => toggleIncognito(),
    onShowSummary: hasSummary && activeId ? () => setSummaryOpen(true) : null,
    onPromptLedger: activeId && !incognito ? () => setLedgerPrompt(true) : null,
    voiceMic: !!cfg.voiceMic, voiceCall: !!cfg.voiceCall, sttEngine: cfg.voiceStt || 'browser',
    callActive: callOpen, onStartCall: () => setCallOpen(o => !o)
  };
  function focusedMsg() {
    const list = messagesRef.current;
    if (!list.length || !kbFocusRef.current) return null;
    return list.find(m => m.id === kbFocusRef.current) || null;
  }
  function stepChat(delta) {
    if (!modeChats.length) return false;
    const at = modeChats.findIndex(c => c.id === activeId);
    const next = at < 0 ? (delta > 0 ? 0 : modeChats.length - 1) : at + delta;
    if (next < 0 || next >= modeChats.length) return false;
    openChat(modeChats[next].id);
    return true;
  }
  kbHandlers.current = {
    toggleSidebar: () => setCollapsed(c => !c),
    commandPalette: () => setCmdkOpen(o => !o),
    searchChats: () => setShowSearch(true),
    newChat: () => newChat(),
    shortcuts: () => setShowShortcuts(x => !x),
    openSettings: () => openSettings('general'),
    toggleIncognito: () => { toggleIncognito(); },
    toggleTheme: () => {
      const next = nextTheme({
        themePref: user?.prefs?.theme,
        preset: presetId(cfg.uiPreset),
        prefersDark: prefersDark(),
        lastDark: lastDarkPalette.current
      });
      if (next.remember) lastDarkPalette.current = next.remember;
      updatePref('theme', next.theme);
    },
    focusComposer: () => { setFocusTick(x => x + 1); },
    attachFiles: () => { window.dispatchEvent(new CustomEvent('oq-attach-files')); },
    toggleWebSearch: () => { if (!webSearchAvailable) return false; setWebSearch(v => !v); },
    stopGeneration: () => { if (!streaming && !queued) return false; stop(); },
    scrollBottom: () => pinToBottom(true),
    promptLedger: () => { if (!activeIdRef.current) return false; setLedgerPrompt(true); },
    toggleArtifacts: () => {
      if (!activeId || incognito) return false;
      if (codeMode) toggleCodePanel(); else setArtPanel(o => !o);
    },
    nextChat: () => stepChat(1),
    prevChat: () => stepChat(-1),
    findInChat: () => { if (!messagesRef.current.length) return false; setFindOpen(true); },
    branchMap: () => { if (!activeIdRef.current || !messagesRef.current.length) return false; setTreeOpen(true); },
    toggleOutline: () => { if (!outline.length) return false; setOutlineOpen(o => !o); },
    focusMode: () => { if (!focusMode && !(activeKey() && messagesRef.current.length)) return false; setFocusMode(o => !o); },
    msgNext: () => stepFocus(1),
    msgPrev: () => stepFocus(-1),
    clearFocus: () => { if (!kbFocusRef.current) return false; setKbFocus(null); },
    msgCopy: () => {
      const m = focusedMsg();
      if (!m) return false;
      copyText(plainContent(m.content)).then(ok => ok && notify(t('Message copied')));
    },
    msgEdit: () => {
      const m = focusedMsg();
      if (!m || m.role !== 'user' || streamingRef.current) return false;
      window.dispatchEvent(new CustomEvent('oq-msg-edit', { detail: { id: m.id } }));
    },
    msgRetry: () => {
      const m = focusedMsg();
      if (!m || m.role !== 'assistant' || streamingRef.current) return false;
      msgActions.current.regenerate?.(m.id);
    },
    msgFork: () => {
      const m = focusedMsg();
      if (!m || streamingRef.current || !activeIdRef.current) return false;
      msgActions.current.fork?.(m.id);
    },
  };

  const kb = resolveKeybinds(user?.prefs);
  const commands = [
    { id: 'new', label: t('New chat'), shortcut: comboLabel(kb.newChat), keywords: 'create start', action: () => newChat() },
    { id: 'sidebar', label: collapsed ? t('Show sidebar') : t('Hide sidebar'), shortcut: comboLabel(kb.toggleSidebar), keywords: 'toggle collapse panel', action: () => setCollapsed(c => !c) },
    ...(((activeId || incognito) && messages.length > 0) || focusMode ? [{ id: 'focus', label: focusMode ? t('Exit focus mode') : t('Enter focus mode'), shortcut: comboLabel(kb.focusMode), keywords: 'reading distraction free immersive zen hide sidebar', action: () => setFocusMode(o => !o) }] : []),
    ...(outline.length ? [{ id: 'outline', label: outlineOpen ? t('Hide contents') : t('Show contents'), shortcut: comboLabel(kb.toggleOutline), keywords: 'outline headings table of contents jump sections', action: () => setOutlineOpen(o => !o) }] : []),
    { id: 'chats', label: codeMode ? t('Browse all sessions') : t('Browse all chats'), keywords: 'overview history search archive', action: onChatsOverviewCb },
    { id: 'artifacts', label: t('Open Artifacts'), keywords: 'documents files library', action: onArtifactsCb },
    { id: 'scheduled', label: t('Scheduled tasks'), keywords: 'tasks recurring timer automation schedule', action: onScheduledCb },
    { id: 'search', label: t('Search chats'), shortcut: comboLabel(kb.searchChats), keywords: 'find message text', action: () => setShowSearch(true) },
    { id: 'shortcuts', label: t('Keyboard shortcuts'), shortcut: comboLabel(kb.shortcuts), keywords: 'keys help hotkeys', action: () => setShowShortcuts(true) },
    { id: 'projects', label: t('Open Projects'), keywords: 'project workspace organize', action: () => openProjects(null) },
    { id: 'incognito', label: incognito ? t('Exit incognito') : t('Start incognito chat'), shortcut: comboLabel(kb.toggleIncognito), keywords: 'private ghost', action: () => toggleIncognito() },
    { id: 'modeldocs', label: t('Model docs'), keywords: 'models compare docs catalog capabilities', action: onDocsCb },
    { id: 'settings', label: t('Open settings'), shortcut: comboLabel(kb.openSettings), keywords: 'preferences account theme', action: () => openSettings('general') },
    { id: 'promptledger', label: t('What gets sent'), shortcut: comboLabel(kb.promptLedger), keywords: 'prompt inspect context debug tokens', action: () => { if (activeId) setLedgerPrompt(true); } },
    { id: 'keybinds', label: t('Customize shortcuts'), keywords: 'keybinds hotkeys keys remap', action: () => openSettings('keybinds') },
    ...(can(user, 'admin.panel') ? [{ id: 'admin', label: t('Open admin panel'), keywords: 'models users connection providers', action: onAdminCb }] : []),
    ...(can(user, 'admin.interface') ? [{ id: 'build', label: t('Enter build mode'), keywords: 'theme builder design layout customise interface', action: () => { try { localStorage.setItem('oq-build-mode', '1'); } catch {} window.location.reload(); } }] : []),
    ...(can(user, 'admin.models') ? [{ id: 'playground', label: t('Open playground'), keywords: 'test model tune sampling kwargs prompt', action: onPlaygroundCb }] : []),
    ...(can(user, 'admin.panel') ? [{ id: 'changelog', label: t('View changelog'), keywords: 'updates version', action: () => setDocModal('changelog') }] : []),
    { id: 'credits', label: t('View credits'), keywords: 'about', action: () => setDocModal('credits') },
    { id: 'license', label: t('View licensing'), keywords: 'legal', action: () => setDocModal('license') },
    { id: 'privacy', label: t('View privacy & security'), keywords: 'legal data incognito gdpr cookies', action: () => setDocModal('privacy') },
    { id: 'logout', label: t('Log out'), keywords: 'sign out exit', action: () => logout() }
  ];

  const contextRing = activeId || (incognito && messages.length > 0)
    ? <ContextRing chatId={activeId} modelId={currentId} revision={ctxRevision} streaming={streaming || queued} live={liveCtx} snapshot={incognitoContext} onUsage={onUsageCb} className="chat-ring" />
    : null;

  const modelPicker = (
    <div className="topbar-model tbm-flex">
      <ModelDropdown models={models} modelsReady={modelsReady} currentId={currentId} onSelect={pickModel} extended={extended} onToggleExtended={() => setExtended(e => !e)} reasoningEffort={reasoningEffort} onSetEffort={setReasoningEffort} kwargValues={kwargValues} onSetKwarg={setKwarg} advanced={can(user, 'chats.advanced')} up={false} />
      {contextRing}
    </div>
  );

  const callDock = callRender ? (
    <CallPanel chatId={incognito ? 'incognito' : activeId} model={model} active={callOpen}
      voice={{ stt: cfg.voiceStt || 'browser', tts: cfg.voiceTts || 'browser', ttsVoice: cfg.voiceTtsVoice || '', ttsSpeed: cfg.voiceTtsSpeed || 1 }}
      onSendText={(txt) => send([], txt, { call: true })} />
  ) : null;

  const pageOpen = showProjects || !!libPage;
  const { season } = seasonal;
  const SeasonIcon = season && SEASON_ICONS[season.id];
  const seasonTip = seasonal.on ? t('Turn seasonal effects off') : t('Turn seasonal effects on');
  const incognitoTip = incognito ? t('Exit incognito') : t('Incognito chat, not saved');
  const incognitoButton = (
    <button className="paper-btn" onClick={toggleIncognito} data-tip={incognitoTip} aria-label={incognitoTip} disabled={streaming || queued}>
      <Ghost />
    </button>
  );
  const incognitoLabel = incognito ? <span className="incognito-title"><Ghost /> {t('Incognito chat')}</span> : null;
  const pageMenuBtn = (
    <button className="mobile-menu-btn empty-menu" onClick={() => setMobileDrawer(true)} data-tip={t("Menu")} aria-label={t("Menu")}><Menu style={{ width: 20 }} /></button>
  );
  const originProject = activeChat?.originProjectId ? projects.find(p => p.id === activeChat.originProjectId) : null;

  sidebarFns.current = { newChat, openChat, deleteChat, toggleStar, toggleArchive, setChatTags, logout, openProjects, moveChatToProject, createFolder, renameFolder, deleteFolder, reorderFolders, moveChatToFolder, switchMode, alignMode, shareChat, newProject: () => { openProjects(null); setProjectCreate(true); } };

  const streamKey = assistantIdRef.current || '_stream';
  const codeLive = !codeMode ? null
    : streaming ? { id: streamKey, _k: messages.find(m => m.id === streamKey)?._k || '_live', role: 'assistant', content: dispContent, reasoning: dispReason, reasoningSegs: dispSegs, model_id: streamModelRef.current || currentId, startedAt: peek(activeId)?.startedAt, _streaming: true }
    : queued ? { id: '_queued', _k: '_live', role: 'assistant', content: '', startedAt: peek(activeId)?.startedAt, _streaming: true } : null;
  const codeView = codeMode ? (
    <CodeView userName={user?.displayName} modelIcon={model?.staticIcon || ''} chatIcon={model?.showIcon === false ? '' : model?.staticIcon || ''} chat={activeChat} chatId={activeId} booting={booting} loading={threadLoading}
      messages={messages} live={codeLive} liveCalls={liveCalls} phase={phase} status={modelStatus} statusDelay={statusDelay} streaming={streaming || queued}
      files={files} liveFile={liveFile} pendingFiles={pendingFiles} fileFocus={artifactFocus} onFilesChanged={setFiles}
      projects={projects} project={originProject} onOpenProject={() => openProjects(originProject.id)}
      composer={{
        value: input, onChange: (v) => { setInput(v); saveDraft(activeId || 'code', v); },
        onSend: send, onStop: stop, streaming: (streaming || queued) && !pendingAsk, stopping, ended: chatEnded,
        autoFocus: !activeId, focusKey: focusTick, draftId: activeId || 'code',
        panel: plans.plan || question ? <AgentPanel plan={plans.plan} previousPlan={plans.previousPlan} onDismissPlan={dismissPlan} question={question} onAnswer={answerQuestion} onSkip={() => answerQuestion(null)} /> : null,
        models, modelsReady, currentId, onSelect: pickModel, kwargValues, onSetKwarg: setKwarg, reasoningEffort, advanced: can(user, 'chats.advanced'), canUseUnavailable: can(user, 'models.unavailable'), showRouters: can(user, 'admin.panel'),
        extended, onToggleExtended: () => setExtended(e => !e),
        plan: planMode, onPlan: setPlanMode,
        revision: ctxRevision,
        liveTokens: liveCtx,
        onUsage: onUsageCb,
        voiceMic: !!cfg.voiceMic, sttEngine: cfg.voiceStt || 'browser',
        attachCombo: comboLabel(kb.attachFiles)
      }}
      scroll={{ scrollRef, onScroll, onWheel, onTouchMove, showJump, jumpDown }}
      error={chatError} onDismissError={() => dismissError()} onDismissFailure={dismissFailure}
      onRename={renameChat} onToggleStar={() => { if (activeId) toggleStar(activeId); }} onDelete={() => { if (activeId) confirmDeleteChat(activeId); }}
      onRetry={regenerate} onContinue={blocksModel(usage, model) ? null : continueReply} onUndo={undoFiles} onOpenFile={openCodeFile}
      onBuildPlan={() => { setPlanMode(false); send([], t('Go ahead and build the plan.'), { plan: false }); }}
      panelOpen={codePanel} onTogglePanel={toggleCodePanel} onOpenMenu={() => setMobileDrawer(true)} />
  ) : null;

  return (
    <LayoutContext.Provider value={layout}>
    <ThemeProvider user={user} cfg={cfg}>
    <div className={'app' + (incognito ? ' app-incognito' : '') + (bgVisible ? ' has-bg' : '') + (collapsed && !docsTarget && !incognito ? ' sb-collapsed' : '')}>
      <a className="skip-link" href="#oq-composer">{t('Skip to message input')}</a>
      <AppBackground bg={activeBg} />
      <Sidebar user={user} chats={modeChats} mode={codeMode ? 'code' : 'chat'} onMode={onModeCb} chatsLoaded={chatsLoaded} projectsReady={projectsReady} activeId={activeId} appName={cfg.appName} appIcon={cfg.appIcon} onSearch={onSearchCb}
        dest={showProjects ? 'projects' : libPage}
        onArtifacts={onArtifactsCb} onScheduled={onScheduledCb}
        onCustomize={onSkillsCb} onModelDocs={onDocsCb} showModelDocs={cfg.modelDocs !== false} onVersion={onVersionCb}
        docs={docsTarget ? {
          tree: docsNavTree, target: docsTarget, onSelect: onDocsNav, onExit: onDocsExit,
          editing: can(user, 'admin.models') && docsEdit.editing,
          onAddTab: docsAddTab, onAddPage: docsAddPage, onRemoveTab: docsRemoveTab, onRemovePage: docsRemovePage, onRenameTab: docsRenameTab
        } : null}
        onNew={sbNewChat} onOpen={sbOpenChat} onDelete={sbDeleteChat} onToggleStar={sbToggleStar} onToggleArchive={sbToggleArchive} onSetTags={sbSetTags}
        collapsed={collapsed && !docsTarget} onToggle={onToggleSidebarCb}
        mobileOpen={mobileDrawer} onMobileClose={onMobileCloseCb}
        onSettings={onSettingsCb} onUsage={onUsageCb} onAdmin={onAdminCb} waiting={waiting} onPlayground={onPlaygroundCb}
        onCredits={onCreditsCb} onChangelog={onChangelogCb} onLicense={onLicenseCb} onPrivacy={onPrivacyCb} onLogout={sbLogout} version={cfg.version}
        onChatsOverview={onChatsOverviewCb}
        projects={projects} onProjects={sbProjects} onOpenProject={sbOpenProject} onNewProject={sbNewProject} onMoveToProject={sbMoveToProject} onShare={can(user, 'chats.share') ? sbShareChat : null}
        folders={folders} activeFolderId={activeChat ? activeChat.folderId || null : newChatFolder} onCreateFolder={sbCreateFolder} onRenameFolder={sbRenameFolder} onDeleteFolder={sbDeleteFolder} onReorderFolders={sbReorderFolders} onMoveToFolder={sbMoveToFolder} onNewChatInFolder={sbNewChatInFolder}
        busyChats={busyChats} unreadChats={unreadChats} onStopChat={stopChat} />

      {collapsed && !docsTarget && !incognito && (
        <Tip label={t('Open sidebar')} keys={sidebarCombo}>
          <button className="rail-open" onClick={onToggleSidebarCb} aria-label={t('Open sidebar')}>
            <Panel style={{ width: 16 }} />
          </button>
        </Tip>
      )}
      {mobileDrawer && <div className="drawer-backdrop" onClick={() => setMobileDrawer(false)} />}

      <div className="main">
        <Island />
        <ConfirmHost />
        <ThemeSlot name="main.top" />
        {notFound && (
          <NotFound appName={cfg.appName} appIcon={cfg.appIcon} path={location.pathname}
            contact={cfg.supportContact}
            onHome={() => { setNotFound(false); sbNewChat(); }}
            onSearch={() => setShowSearch(true)} />
        )}
        {docsTarget && (
          <div className="lib-overlay mdoc-overlay" role="region" aria-label={t('Model docs')}>
            <Suspense fallback={null}>
              <ModelDocs target={docsTarget} appName={cfg.appName || 'open-quill'} edit={docsEdit}
                canEdit={can(user, 'admin.models')} onNavigate={onDocsNav} onExit={onDocsExit}
                onTry={(id) => { pickModel(id); onDocsExit(); }} />
            </Suspense>
          </div>
        )}
        {showProjects ? (
          <div className="lib-overlay pj-overview" role="region" aria-label={t('Projects')}>
            {pageMenuBtn}
            <ProjectsPanel openId={projectOpenId} composerProps={composerProps}
              startCreate={projectCreate} onCreateHandled={() => setProjectCreate(false)}
              onOpenChat={openProjectChat} onStartChat={startProjectChat}
              onOpenProject={(id) => { setProjectOpenId(id); history.replaceState({}, '', pathForProject(id)); loadProjects(); }} />
          </div>
        ) : libPage === 'artifacts' ? (
          <div className="lib-overlay" role="region" aria-label={t('Artifacts')}>
            {pageMenuBtn}
            <ArtifactsLibrary
              onOpen={(a) => {
                setLibPage(null);
                openChat(a.chatId);
                setArtPanel(true);
                setArtifactFocus({ path: a.path, n: Date.now() });
              }} />
          </div>
        ) : libPage === 'scheduled' ? (
          <div className="lib-overlay" role="region" aria-label={t('Scheduled tasks')}>
            {pageMenuBtn}
            <ScheduledTasks onSearch={() => setShowSearch(true)} onRunTask={runTask}
              onOpenChat={(id) => { setLibPage(null); openChat(id); }}
              models={models} webSearchAvailable={!!cfg.webSearchAvailable} />
          </div>
        ) : libPage ? (
          <div className="lib-overlay chats-overview" role="region" aria-label={libPage === 'sessions' ? t('Sessions') : t('Chats')}>
            {pageMenuBtn}
            <ChatsOverview key={libPage} mode={libPage === 'sessions' ? 'code' : 'chat'} sharedTick={sharedTick} onSearch={() => setShowSearch(true)}
              onOpen={(id) => { setLibPage(null); openChat(id); }} onChatsChanged={() => loadChats()} />
          </div>
        ) : null}

        {empty && !codeMode && !pageOpen && pageMenuBtn}
        {empty && !codeMode && (
          <TopbarActions className="home-actions"
            leading={<>
              {season && (
                <button className={'paper-btn' + (seasonal.on ? '' : ' struck')} onClick={seasonal.toggle} data-tip={seasonTip} aria-label={seasonTip}>
                  <SeasonIcon />
                </button>
              )}
              {incognitoButton}
            </>}
            items={[
              can(user, 'chats.advanced') && { id: 'ctl', icon: <Sliders />, label: t("Chat controls (admin)"), active: ctlOpen, onClick: () => setCtlOpen(o => !o) },
            ]} />
        )}
        {empty && !codeMode && (
          <div className="home-topbar">
            <ModelPickerSlot at="topbar">{modelPicker}</ModelPickerSlot>
            {incognitoLabel}
          </div>
        )}
        {empty && !codeMode && !pageOpen && season && seasonal.on && (
          <Suspense fallback={null}><SeasonScene scenes={season.scenes} preview={seasonal.preview} /></Suspense>
        )}
        {codeMode ? codeView : empty ? (
          <div className="center-wrap">
            <ThemeSlot name="home.above" />
            <Greeting greeting={cfg.greetingsChosen ? greeting : null} holiday={seasonal.holiday} userName={user?.displayName} icon={model?.staticIcon || ''} />
            <ThemeSlot name="composer.above" />
            <div className="composer-wrap">
              <Composer {...composerProps} autoFocus modelUp focusKey={focusTick} />
            </div>
            <div className="qp-slot">
              {cfg.quickPrompts && cfg.quickPrompts.length > 0 && (
                <QuickPrompts prompts={cfg.quickPrompts} visible={!incognito && !input.trim()} disabled={streaming} onPick={(p) => send([], p)} />
              )}
              {incognito && <div className="incognito-note">{t('Incognito mode is on. Nothing in this chat will be saved.')}</div>}
            </div>
            <ThemeSlot name="home.below" />
          </div>
        ) : (
          <>
            <ChatTopbar
              lead={<ModelPickerSlot at="topbar">{modelPicker}</ModelPickerSlot>} label={incognitoLabel}
              chat={activeChat} chatId={activeId} project={activeProject} booting={booting} shared={chatShared}
              projects={projects} busy={busyChats.includes(activeId)}
              onOpenMenu={() => setMobileDrawer(true)} onOpenProject={openProjects} onRename={renameChat}
              onStopChat={stopChat} onToggleStar={toggleStar} onToggleArchive={toggleArchive} onSetTags={setChatTags} allTags={allTags} onMoveToProject={moveChatToProject} folders={folders} onMoveToFolder={moveChatToFolder} onDelete={deleteChat} onShare={can(user, 'chats.share') ? shareChat : null}
              actions={
              <TopbarActions
                leading={incognito && incognitoButton}
                items={[
                  activeId && (files.length > 0 || artPanel) && { id: 'artifacts', icon: <Artifact />, label: t('Artifacts'), active: artPanel, onClick: () => setArtPanel(o => !o) },
                  hasSummary && activeId && { id: 'summary', icon: <Compact />, label: t("Conversation memory"), onClick: () => setSummaryOpen(true) },
                  messages.length > 0 && { id: 'copyall', icon: <Copy />, label: t('Copy all'), onClick: () => copyConversation() },
                  can(user, 'chats.advanced') && (activeId || incognito) && { id: 'ctl', icon: <Sliders />, label: t("Chat controls (admin)"), active: ctlOpen, onClick: () => setCtlOpen(o => !o) },
                  messages.length > 0 && user?.prefs?.threadFind !== false && { id: 'find', icon: <Search />, label: t('Find in conversation'), active: findOpen, onClick: () => (findOpen ? closeFind() : setFindOpen(true)) },
                  activeId && messages.length > 0 && user?.prefs?.branchMap !== false && { id: 'tree', icon: <Fork />, label: t('Branch map'), active: treeOpen, onClick: () => setTreeOpen(o => !o) },
                  outline.length > 1 && user?.prefs?.threadOutline !== false && { id: 'outline', icon: <TextIcon />, label: t('Contents'), active: outlineOpen, onClick: () => setOutlineOpen(o => !o) },
                  (activeId || incognito) && messages.length > 0 && { id: 'focus', icon: <Expand />, label: focusMode ? t('Exit focus mode') : t('Focus mode'), active: focusMode, onClick: () => setFocusMode(o => !o) },
                ]} />
              } />
            {findOpen && user?.prefs?.threadFind !== false && <ThreadFind scrollRef={scrollRef} revision={findRevision} onMatches={onFindMatches} onClose={closeFind} />}
            <div className="scroll-area" id="oq-thread" ref={scrollRef} onScroll={onScroll} onWheel={onWheel} onTouchMove={onTouchMove}>
              <div className={'thread' + (heavyThread ? ' virt' : '') + (findOpen ? ' finding' : '') + (threadSwap ? ' swapping' : '')}
                role="log" aria-label={t('Conversation')} aria-live="polite" aria-relevant="additions text" aria-busy={streaming ? 'true' : 'false'}>
                {threadLoading && messages.length === 0 && <ThreadSkeleton />}
                {(() => {
                  const streamKey = assistantIdRef.current || '_stream';
                  const resumed = streaming ? messages.find(m => m.id === streamKey) : null;
                  const renderList = streaming
                    ? [...messages.filter(m => m !== resumed), { id: streamKey, _k: resumed?._k || streamKey, role: 'assistant', content: dispContent, reasoning: dispReason, reasoningSegs: dispSegs, model_id: streamModelRef.current || currentId, _streaming: true }]
                    : messages;
                  let lastA = null;
                  for (let i = renderList.length - 1; i >= 0; i--) if (renderList[i].role === 'assistant') { lastA = renderList[i]; break; }
                  return renderList.map(msg => (
                    <React.Fragment key={msg._k || msg.id}>
                    <Message msg={msg} speech={speech} latest={msg === lastA} model={resolveMsgModel(msg, model)} chatId={chatShared ? null : askKey} pins={chatPins} chatEnded={chatEnded}
                      canContinue={(canContinue || !!msg.truncated) && !streaming && !chatEnded && msg === lastA && !msg._streaming && !blocksModel(usage, model)}
                      onContinue={continueReply}
                      steers={msg._streaming ? liveSteers : (msg.steers || null)}
                      status={msg._streaming ? modelStatus : null}
                      statusDelay={statusDelay}
                      streaming={!!msg._streaming} phase={msg._streaming ? phase : 'static'} liveCall={msg._streaming ? liveCall : null} liveCalls={msg._streaming ? liveCalls : EMPTY_CALLS}
                      onTogglePinFile={chatShared || incognito ? null : togglePinFile} onRegenerate={regenerate} onEdit={editMessage} onEditAssistant={editAssistantMessage} onDelete={deleteMessage} onSelectBranch={selectBranch} onFork={incognito ? null : forkChat} onTogglePin={chatShared || incognito ? null : togglePin}
                      showSpeed={showMsgSpeed}
                      showIcon={msg.role === 'assistant' && (layout.replyIcon === 'every' || (lastA && msg.id === lastA.id))}
                      fadeWords={fadeWords} />
                    {msg.failure && <ChatError {...msg.failure} onDismiss={() => dismissFailure(msg.id)} />}
                    </React.Fragment>
                  ));
                })()}
                {chatError && <ChatError {...chatError} onDismiss={() => dismissError()} />}
                <QueuedMessages items={queuedList} onRemove={(id) => setQueue(l => l.filter(x => x.id !== id))} />
                {queued && !streaming && (
                  <div className="msg assistant"><div className="queue-wait"><BrandMark className="think-dot" state="thinking" /> {t("Waiting for queue…")}</div></div>
                )}
                {compacting && <CompactingBar />}
                <div className="thread-pad" />
              </div>
            </div>
            {user?.prefs?.threadRail === true && <ThreadRail items={railList} scrollRef={scrollRef} matches={findMatches} onJump={railJump} />}
            {outlineOpen && outline.length > 0 && user?.prefs?.threadOutline !== false && <Outline items={outline} onJump={outlineJump} onClose={() => setOutlineOpen(false)} />}
            <div className={'composer-wrap active-composer' + (layout.floatingComposer ? ' floating' : '')}>
              {user?.prefs?.engineStrip === true && <EngineStrip telemetry={telemetry} streaming={streaming} route={routeInfo} />}
              {callDock}
              {chatShared ? <SharedBar owner={chatShared.owner} busy={copying} onCopy={can(user, 'chats.create') ? copySharedChat : null} /> : <Composer {...composerProps} thread focusKey={focusTick}
                jump={showJump ? <button className="to-bottom" onClick={jumpDown} data-tip={t('Jump to latest')} aria-label={t('Jump to latest')}><Down style={{ width: 17 }} /></button> : null}
                panel={plans.plan || question ? <AgentPanel plan={plans.plan} previousPlan={plans.previousPlan} onDismissPlan={dismissPlan} question={question} onAnswer={answerQuestion} onSkip={() => answerQuestion(null)} /> : null}
                contextRing={contextRing} footer={layout.id === 'card' ? <Disclaimer text={cfg.disclaimer} /> : null} />}
              {layout.id !== 'card' && <Disclaimer text={cfg.disclaimer} />}
            </div>
          </>
        )}
      </div>

      {!codeMode && artPanel && activeId && !incognito && !callOpen && !pageOpen && (
        <ChatArtifacts chatId={activeId} files={files} live={liveFile} pending={pendingFiles} focus={artifactFocus}
          busy={streaming || queued} projectId={activeChat?.projectId || null} projects={projects}
          onFilesChanged={setFiles} onClose={() => setArtPanel(false)} />
      )}
      {ctlOpen && can(user, 'chats.advanced') && (
        <ChatControls chatId={activeId || null} initialParams={chatGenParams} initialOverride={chatSysOverride} onChange={(p, o) => { setChatGenParams(p && Object.keys(p).length ? p : null); setChatSysOverride(o || ''); }} onClose={() => setCtlOpen(false)} />
      )}

      {shareTarget && <ShareDialog {...shareTarget} onClose={() => setShareTarget(null)} onLeft={() => setSharedTick(n => n + 1)} />}
      {summaryOpen && activeId && (
        <SummaryModal chatId={activeId} onClose={() => setSummaryOpen(false)}
          onChanged={(has) => { setHasSummary(has); }} />
      )}


      {settings && <SettingsModal user={user} cfg={cfg} tab={settings.tab} onTab={(tab) => setSettings(s => ({ ...s, tab }))} browseSkills={!!settings.browse} onClose={onSettingsClosed} onUpdated={setUser} onDeleted={() => { clearPrivateStorage(); location.href = '/'; }} onExportChats={exportAllChats} onImportChats={importChats}
        onChangelog={() => { setSettings(null); setDocModal('changelog'); }}
        onTrySkill={(sk) => { newChat(); setInput('/' + sk.name + ' '); setFocusTick(n => n + 1); }} />}
      {can(user, 'admin.panel') && cfg.setupComplete === false && !setupDone && (
        <Suspense fallback={null}><SetupGuide appName={cfg.appName || 'open-quill'} onDone={onSetupDone} /></Suspense>
      )}
      {showSearch && <SearchModal onClose={() => setShowSearch(false)} onOpen={(id) => openChat(id)} />}
      {ledgerPrompt && activeId && (
        <PromptLedger chatId={activeId} modelId={currentId} onClose={() => setLedgerPrompt(false)} />
      )}
      {chordHint && <ChordHint hint={chordHint} />}
      {showShortcuts && <ShortcutsModal prefs={user?.prefs} onClose={() => setShowShortcuts(false)} onCustomize={() => { setShowShortcuts(false); openSettings('keybinds'); }} />}
      {treeOpen && activeId && user?.prefs?.branchMap !== false && <BranchTree chatId={activeId} onSelect={selectBranch} onJump={jumpToMessage} onClose={() => setTreeOpen(false)} onChanged={async () => { await refreshMessages(activeId); setTimeout(() => scrollBottom(false), 20); notify(t('Message copied into this branch')); }} />}
      <Lightbox />
      <FilePreview />
      <Suspense fallback={null}>
        {showAdmin && can(user, 'admin.panel') && <AdminPanel user={user} onClose={() => { setShowAdmin(false); if (shouldResetPath('admin', location.pathname)) history.pushState({}, '', screenReturn.current); }} />}
        {showPlayground && can(user, 'admin.models') && <Playground user={user} onClose={() => { setShowPlayground(false); if (shouldResetPath('playground', location.pathname)) history.pushState({}, '', screenReturn.current); }} />}
      </Suspense>
      {docModal === 'credits' && <DocModal title={t("Credits")} name="credits" serif onClose={() => setDocModal(null)} />}
      {docModal === 'license' && <DocModal title={t("Licensing")} name="license" onClose={() => setDocModal(null)} />}
      {docModal === 'privacy' && <DocModal title={t("Privacy & security")} name="privacy" onClose={() => setDocModal(null)} />}
      {docModal === 'changelog' && <DocModal title={t("Changelog")} name="changelog" onClose={() => setDocModal(null)} />}
      {cmdkOpen && <CommandPalette commands={commands} ready={modelsReady && chatsLoaded} onClose={() => setCmdkOpen(false)} />}
    </div>
    {can(user, 'admin.interface') && <Suspense fallback={null}><BuildMode user={user} /></Suspense>}
    <ViewFrame view={user?.view} />
    </ThemeProvider>
    </LayoutContext.Provider>
  );
}