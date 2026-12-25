import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import CodeTranscript, { CodeMark } from './CodeTranscript.jsx';
import CodeComposer from './CodeComposer.jsx';
import CodeFiles, { CHANGES_VIEW, FILES_VIEW } from './CodeFiles.jsx';
import CodeActivity from './CodeActivity.jsx';
import CodeMenu, { MenuItem, MenuSep } from './CodeMenu.jsx';
import ChatError from '../chat/ChatError.jsx';
import ThreadSkeleton from '../chat/ThreadSkeleton.jsx';
import Tip from '../ui/Tip.jsx';
import ResizeHandle, { storedWidth } from '../ui/ResizeHandle.jsx';
import { ChevDown, PanelRight, Download, DotsV, Down, ListChecks, Menu, Pencil, Copy, Star, Trash } from '../ui/icons.jsx';
import { copyText } from '../../lib/clipboard.js';
import { notify } from '../../lib/notify.js';
import { pathForCode } from '../../lib/route.js';
import { sessionChanges } from '../../lib/codeview.js';
import { useDismiss } from '../../lib/dismiss.js';
import { useCodeAccess } from '../../lib/codeaccess.js';
import { t, tk } from '../../i18n.jsx';

const PANEL_KEY = 'oq-code-files-w';
const PANEL_MIN = 320;
const MAIN_MIN = 360;
const ACTIVITY_KEY = 'oq-code-activity';
const ACTIVITY_ROOM = 1040;
const ACTIVITY_WIDTH_KEY = 'oq-code-activity-w';
const DETAILS_KEY = 'oq-code-details';

function clampActivity(w) { return Math.max(180, Math.min(w, 480, Math.round(window.innerWidth * 0.35))); }

function readOn(key) {
  try { return localStorage.getItem(key) !== '0'; } catch { return true; }
}

function saveOn(key, on) {
  try { localStorage.setItem(key, on ? '1' : '0'); } catch {}
}

function useWidth(ref) {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const ro = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, [ref]);
  return width;
}

function SessionMenu({ open, setOpen, anchorRef, align, chat, onRename, onCopyLink, onToggleStar, onDelete, zipHref, details, onToggleDetails }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      const run = k === 'r' ? onRename : k === 'c' ? onCopyLink : k === 'd' ? onDelete : null;
      if (!run) return;
      e.preventDefault();
      setOpen(false);
      run();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onRename, onCopyLink, onDelete, setOpen]);
  return (
    <CodeMenu open={open} setOpen={setOpen} anchorRef={anchorRef} align={align} label={t('Session options')}>
      <MenuItem icon={<Pencil />} kbd="R" onClick={() => { setOpen(false); onRename(); }}>{t('Rename')}</MenuItem>
      <MenuItem icon={<Copy />} kbd="C" onClick={() => { setOpen(false); onCopyLink(); }}>{t('Copy link')}</MenuItem>
      <MenuItem icon={<Star />} onClick={() => { setOpen(false); onToggleStar(); }}>{chat?.starred ? t('Unstar') : t('Star')}</MenuItem>
      <MenuItem icon={<Download />} onClick={() => { setOpen(false); window.location.href = zipHref; }}>{t('Download all files')}</MenuItem>
      <MenuItem icon={<ListChecks />} checked={details} onClick={() => { setOpen(false); onToggleDetails(); }}>{t('Show step details')}</MenuItem>
      <MenuSep />
      <MenuItem icon={<Trash />} danger kbd="D" onClick={() => { setOpen(false); onDelete(); }}>{t('Delete')}</MenuItem>
    </CodeMenu>
  );
}

function SessionHeader({ chat, chatId, panelOpen, onTogglePanel, activity, activityOpen, onToggleActivity, details, onToggleDetails, onRename, onToggleStar, onDelete, onOpenMenu }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [menu, setMenu] = useState(null);
  const chevRef = useRef(null);
  const moreRef = useRef(null);
  const activityRef = useRef(null);
  useDismiss(!!activity, onToggleActivity, activityRef);
  const title = chat && chat.title && chat.title !== 'New chat' ? chat.title : t('Untitled session');
  const zipHref = '/api/chats/' + chatId + '/zip';
  const startRename = () => { setDraft(chat?.title && chat.title !== 'New chat' ? chat.title : ''); setEditing(true); };
  const commit = () => { setEditing(false); const v = draft.trim(); if (v && v !== chat?.title) onRename(v); };
  const copyLink = async () => { if (await copyText(location.origin + pathForCode(chatId))) notify(t('Link copied'), { icon: 'copy' }); };
  const menuProps = { chat, onRename: startRename, onCopyLink: copyLink, onToggleStar, onDelete, zipHref, details, onToggleDetails };
  return (
    <div className="cx-head">
      <div className="cx-head-left">
        <button type="button" className="cx-hbtn cx-menu-btn" onClick={onOpenMenu} aria-label={t('Menu')}><Menu /></button>
        {editing ? (
          <input className="cx-title-input" autoFocus value={draft} placeholder={t('Session name')} aria-label={t('Session name')}
            onChange={(e) => setDraft(e.target.value)} onBlur={commit}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } else if (e.key === 'Escape') { e.preventDefault(); setEditing(false); } }} />
        ) : (
          <button type="button" className="cx-title" onClick={startRename} aria-label={t('{title}, rename session', { title })}>{title}</button>
        )}
        <button type="button" ref={chevRef} className={'cx-hbtn' + (menu === 'title' ? ' on' : '')} aria-label={t('More options for {title}', { title })}
          aria-haspopup="menu" aria-expanded={menu === 'title'} onClick={() => setMenu(m => (m === 'title' ? null : 'title'))}><ChevDown /></button>
        <SessionMenu open={menu === 'title'} setOpen={(v) => setMenu(v ? 'title' : null)} anchorRef={chevRef} align="left" {...menuProps} />
      </div>
      <div className="cx-head-right">
        <div className="cx-activity-wrap" ref={activityRef}>
          <Tip label={activityOpen ? t('Hide activity') : t('Show activity')}>
            <button type="button" className={'cx-hbtn lg' + (activityOpen ? ' on' : '')} onClick={onToggleActivity}
              aria-label={activityOpen ? t('Hide activity') : t('Show activity')} aria-expanded={activityOpen}><ListChecks /></button>
          </Tip>
          {activity}
        </div>
        <Tip label={panelOpen ? t('Hide files') : t('Show files')} keys="Alt+A">
          <button type="button" className={'cx-hbtn lg' + (panelOpen ? ' on' : '')} onClick={onTogglePanel}
            aria-label={panelOpen ? t('Hide files') : t('Show files')} aria-pressed={panelOpen}><PanelRight /></button>
        </Tip>
        <button type="button" ref={moreRef} className={'cx-hbtn lg' + (menu === 'more' ? ' on' : '')} aria-label={t('More options')}
          aria-haspopup="menu" aria-expanded={menu === 'more'} onClick={() => setMenu(m => (m === 'more' ? null : 'more'))}><DotsV /></button>
        <SessionMenu open={menu === 'more'} setOpen={(v) => setMenu(v ? 'more' : null)} anchorRef={moreRef} align="right" {...menuProps} />
      </div>
    </div>
  );
}

const HELLO = [
  [tk('What’s up next, {name}?'), tk('What’s up next?')],
  [tk('What are we building, {name}?'), tk('What are we building?')],
  [tk('Ready when you are, {name}.'), tk('Ready when you are.')],
  [tk('What should we make today, {name}?'), tk('What should we make today?')],
  [tk('Got something to fix, {name}?'), tk('Got something to fix?')]
];

function CodeHero({ icon, userName }) {
  const [line] = useState(() => HELLO[Math.floor(Math.random() * HELLO.length)]);
  const first = (userName || '').split(' ')[0];
  return (
    <header className="cx-hero">
      <span className="cx-hero-mark"><CodeMark icon={icon} className="cx-hero-weave" state="idle" /></span>
      <h1>{first ? t(line[0], { name: first }) : t(line[1])}</h1>
    </header>
  );
}

function PlanPrompt({ onBuild, onKeep }) {
  useEffect(() => {
    const onKey = (e) => {
      const el = document.activeElement;
      if (e.ctrlKey || e.metaKey || e.altKey || (el && /^(INPUT|TEXTAREA)$/.test(el.tagName) && el.value)) return;
      if (e.key === '1') { e.preventDefault(); onBuild(); }
      else if (e.key === '2') { e.preventDefault(); onKeep(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onBuild, onKeep]);
  return (
    <div className="cx-plan" role="group" aria-label={t('Plan ready')}>
      <div className="cx-plan-title">{t('Would you like to proceed with this plan?')}</div>
      <button type="button" className="cx-plan-opt primary" onClick={onBuild}>
        <span className="cx-plan-num">1</span>
        <span>{t('Yes, switch to Auto and build it')}</span>
      </button>
      <button type="button" className="cx-plan-opt" onClick={onKeep}>
        <span className="cx-plan-num">2</span>
        <span>{t('No, keep planning')}</span>
      </button>
    </div>
  );
}

export default function CodeView({
  userName, modelIcon, chatIcon, chat, chatId, booting, loading, messages, live, liveCalls, phase, status, statusDelay, streaming,
  files, liveFile, pendingFiles, fileFocus, onFilesChanged, projects, project, onOpenProject, composer, scroll, error, onDismissError, onDismissFailure,
  onRename, onToggleStar, onDelete, onRetry, onContinue, onUndo, onOpenFile, panelOpen, onTogglePanel, onOpenMenu, onBuildPlan
}) {
  const [wide, setWide] = useState(false);
  const [keptPlan, setKeptPlan] = useState(null);
  const access = useCodeAccess(chatId);
  const rootRef = useRef(null);
  const panelRef = useRef(null);
  const clampPanel = useCallback((w) => {
    const room = rootRef.current ? rootRef.current.clientWidth : window.innerWidth;
    return Math.max(PANEL_MIN, Math.min(w, room - MAIN_MIN));
  }, []);
  const [panelW, setPanelW] = useState(() => storedWidth(PANEL_KEY, clampPanel));
  const [activityPref, setActivityPref] = useState(() => readOn(ACTIVITY_KEY));
  const [details, setDetails] = useState(() => readOn(DETAILS_KEY));
  const [activityPop, setActivityPop] = useState(false);
  const [activityW, setActivityW] = useState(() => storedWidth(ACTIVITY_WIDTH_KEY, clampActivity));
  const activityRef = useRef(null);
  const width = useWidth(rootRef);
  const fresh = !chatId && !booting;
  const showPanel = !!chatId && panelOpen;
  const last = messages[messages.length - 1];
  const planReady = !streaming && !live && !!last && last.role === 'assistant' && !!last.plan && keptPlan !== last.id;
  const planPanel = planReady
    ? <PlanPrompt onBuild={() => { setKeptPlan(last.id); onBuildPlan(); }} onKeep={() => { setKeptPlan(last.id); document.getElementById('oq-composer')?.focus(); }} />
    : null;

  const liveId = live?.id || null;
  const liveText = live?.content || '';
  const finished = liveText.slice(0, liveText.lastIndexOf(']]') + 2);
  const known = useMemo(() => new Set(files.map(f => f.path)), [files]);
  const changes = useMemo(() => sessionChanges(messages.filter(m => m.id !== liveId), finished).filter(c => known.has(c.path)),
    [messages, liveId, finished, known]);
  const docked = !!chatId && !showPanel && width >= ACTIVITY_ROOM;
  const closeActivity = useCallback(() => setActivityPop(false), []);
  const toggleActivity = () => {
    if (!docked) { setActivityPop(o => !o); return; }
    saveOn(ACTIVITY_KEY, !activityPref);
    setActivityPref(!activityPref);
  };
  const toggleDetails = () => {
    saveOn(DETAILS_KEY, !details);
    setDetails(!details);
  };
  const openFrom = (path) => { setActivityPop(false); onOpenFile(path); };
  const activity = (
    <CodeActivity access={access} files={files} changes={changes} live={liveFile} project={project} onOpenProject={onOpenProject}
      onOpenFile={openFrom} onOpenFiles={() => openFrom(FILES_VIEW)} onOpenChanges={() => openFrom(CHANGES_VIEW)} />
  );

  useEffect(() => { setWide(false); setActivityPop(false); }, [chatId]);
  useEffect(() => { if (docked) setActivityPop(false); }, [docked]);

  return (
    <div ref={rootRef} className={'code-view' + (fresh ? ' fresh' : '') + (showPanel ? ' with-panel' : '') + (wide && showPanel ? ' panel-wide' : '')}>
      <div className="cx-main">
        {chatId ? (
          <SessionHeader chat={chat} chatId={chatId} details={details} onToggleDetails={toggleDetails} panelOpen={showPanel} onTogglePanel={onTogglePanel}
            activity={!docked && activityPop ? activity : null} activityOpen={docked ? activityPref : activityPop} onToggleActivity={docked ? toggleActivity : activityPop ? closeActivity : toggleActivity}
            onRename={onRename} onToggleStar={onToggleStar} onDelete={onDelete} onOpenMenu={onOpenMenu} />
        ) : (
          <div className="cx-head blank">
            <button type="button" className="cx-hbtn cx-menu-btn" onClick={onOpenMenu} aria-label={t('Menu')}><Menu /></button>
          </div>
        )}
        <div className="cx-scroll" id="oq-thread" ref={scroll.scrollRef} onScroll={scroll.onScroll} onWheel={scroll.onWheel} onTouchMove={scroll.onTouchMove}>
          <div className={'thread cx-thread' + (fresh ? ' fresh' : '')} role="log" aria-label={t('Conversation')} aria-live="polite" aria-busy={streaming ? 'true' : 'false'}>
            {fresh && <CodeHero icon={modelIcon} userName={userName} />}
            {loading && messages.length === 0 && <ThreadSkeleton />}
            <CodeTranscript messages={messages} live={live} liveCalls={liveCalls} phase={phase} status={status} statusDelay={statusDelay} modelIcon={chatIcon} chatId={chatId} files={files} verbose={details} liveFile={liveFile}
              onOpenFile={onOpenFile} onRetry={onRetry} onContinue={onContinue} onUndo={onUndo} onDismissFailure={onDismissFailure} />
            {error && <ChatError {...error} onDismiss={onDismissError} />}
            <div className="thread-pad" />
          </div>
        </div>
        <div className="composer-wrap active-composer">
          {scroll.showJump && (
            <button type="button" className="cx-jump" onClick={scroll.jumpDown} aria-label={t('Jump to latest')}><Down /></button>
          )}
          <CodeComposer empty={fresh} access={access} chatId={chatId} {...composer} panel={composer.panel || planPanel} />
        </div>
      </div>
      {docked && activityPref && (
        <div ref={activityRef} className="cx-activity-dock" style={activityW ? { width: activityW } : undefined}>
          <ResizeHandle className="cx-activity-resizer" edge="left" targetRef={activityRef} clamp={clampActivity} storageKey={ACTIVITY_WIDTH_KEY}
            label={t('Resize activity list')} hideLabel={t('Hide activity')} onCommit={setActivityW} onHide={toggleActivity} />
          {activity}
        </div>
      )}
      {showPanel && (
        <div ref={panelRef} className="cx-panel-slot" style={panelW && !wide ? { width: panelW } : undefined}>
          {!wide && <ResizeHandle className="cx-panel-resizer" edge="left" targetRef={panelRef} clamp={clampPanel} storageKey={PANEL_KEY}
            label={t('Resize files panel')} hideLabel={t('Hide files')} onCommit={setPanelW} onHide={onTogglePanel} />}
          <CodeFiles chatId={chatId} files={files} changes={changes} live={liveFile} pending={pendingFiles} busy={streaming} focus={fileFocus}
            projects={projects} projectId={project?.id || null}
            onFilesChanged={onFilesChanged} onClose={onTogglePanel} wide={wide} onToggleWide={() => setWide(w => !w)} />
        </div>
      )}
    </div>
  );
}