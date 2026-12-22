import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Viewer from '../artifacts/Viewer.jsx';
import SaveToProject from '../artifacts/SaveToProject.jsx';
import CodeMenu, { MenuItem, MenuSep } from './CodeMenu.jsx';
import Tip from '../ui/Tip.jsx';
import CodeDiff, { Counts } from './CodeDiff.jsx';
import { FileIcon } from './CodeTranscript.jsx';
import { totals } from '../../lib/codeview.js';
import { Search, FilePlus, Upload, Download, Expand, Collapse, X, Dots, Chevron, ChevDown, Folder, FolderOpen, FileText, ListChecks, Pencil, Trash, Copy } from '../ui/icons.jsx';
import { api } from '../../lib/api.js';
import { notify } from '../../lib/notify.js';
import { copyText } from '../../lib/clipboard.js';
import { askConfirm } from '../../lib/confirm.js';
import { buildTree, extOf, baseName, ancestorDirs } from '../../lib/artifacts.js';
import { t } from '../../i18n.jsx';

const TREE_KEY = 'oq-code-tree';
const MAX_TABS = 8;
export const CHANGES_VIEW = '*changes';
export const FILES_VIEW = '*files';
const MemoViewer = React.memo(Viewer);

function readTreePref() {
  try { return localStorage.getItem(TREE_KEY) === '1'; } catch { return false; }
}

function RenameInput({ initial, onDone }) {
  const [v, setV] = useState(initial);
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    const dot = initial.lastIndexOf('.');
    el.setSelectionRange(0, dot > 0 ? dot : initial.length);
  }, [initial]);
  return (
    <input ref={ref} className="cx-frow-input" value={v} spellCheck={false} aria-label={t('New name')}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => onDone(v)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); onDone(v); }
        else if (e.key === 'Escape') { e.preventDefault(); onDone(null); }
      }} />
  );
}

function FileRow({ f, depth, selected, writing, saving, renaming, onOpen, onAction }) {
  const [menu, setMenu] = useState(false);
  const rowRef = useRef(null);
  const btnRef = useRef(null);
  const anchorRef = useRef(null);
  const name = baseName(f.path);
  const openMenu = (fromRow) => { anchorRef.current = fromRow ? rowRef.current : btnRef.current; setMenu(true); };
  return (
    <div ref={rowRef} className={'cx-frow' + (selected ? ' on' : '') + (writing ? ' writing' : '')} style={{ '--depth': depth }}
      role="treeitem" aria-selected={selected} tabIndex={0} data-tip={f.path}
      onClick={() => onOpen(f.path)}
      onKeyDown={(e) => { if (e.key === 'Enter') onOpen(f.path); else if (e.key === 'F2') onAction('rename', f.path); else if (e.key === 'Delete') onAction('delete', f.path); }}
      onContextMenu={(e) => { e.preventDefault(); openMenu(true); }}>
      <span className="cx-frow-ic"><FileIcon path={f.path} /></span>
      {renaming ? <RenameInput initial={name} onDone={(v) => onAction('renamed', f.path, v)} /> : <span className="cx-frow-name">{name}</span>}
      {(writing || saving) && <span className="cx-frow-live" aria-label={writing ? t('Writing…') : t('Saving…')} />}
      {!renaming && (
        <button type="button" ref={btnRef} className="cx-frow-more" aria-label={t('More options for {name}', { name })}
          aria-haspopup="menu" aria-expanded={menu} onClick={(e) => { e.stopPropagation(); if (menu) setMenu(false); else openMenu(false); }}><Dots /></button>
      )}
      <CodeMenu open={menu} setOpen={setMenu} anchorRef={anchorRef} align="right" label={name}>
        <MenuItem icon={<FileText />} onClick={() => { setMenu(false); onOpen(f.path); }}>{t('Open')}</MenuItem>
        <MenuItem icon={<Pencil />} kbd="F2" onClick={() => { setMenu(false); onAction('rename', f.path); }}>{t('Rename')}</MenuItem>
        <MenuItem icon={<Download />} onClick={() => { setMenu(false); onAction('download', f.path); }}>{t('Download')}</MenuItem>
        <MenuItem icon={<Copy />} onClick={() => { setMenu(false); onAction('copy', f.path); }}>{t('Copy path')}</MenuItem>
        <MenuSep />
        <MenuItem icon={<Trash />} danger kbd="Del" onClick={() => { setMenu(false); onAction('delete', f.path); }}>{t('Delete')}</MenuItem>
      </CodeMenu>
    </div>
  );
}

function FolderRow({ node, depth, open, onToggle, onAction }) {
  const [menu, setMenu] = useState(false);
  const btnRef = useRef(null);
  return (
    <div className="cx-frow folder" style={{ '--depth': depth }} role="treeitem" aria-expanded={open} tabIndex={0} data-tip={node.path}
      onClick={() => onToggle(node.path)}
      onKeyDown={(e) => { if (e.key === 'Enter') onToggle(node.path); }}
      onContextMenu={(e) => { e.preventDefault(); setMenu(true); }}>
      <span className="cx-frow-ic"><ChevDown className={'cx-fchev' + (open ? '' : ' shut')} /></span>
      <span className="cx-frow-name">{node.name}</span>
      <button type="button" ref={btnRef} className="cx-frow-more" aria-label={t('More options for {name}', { name: node.name })}
        aria-haspopup="menu" aria-expanded={menu} onClick={(e) => { e.stopPropagation(); setMenu(m => !m); }}><Dots /></button>
      <CodeMenu open={menu} setOpen={setMenu} anchorRef={btnRef} align="right" label={node.name}>
        <MenuItem icon={<FilePlus />} onClick={() => { setMenu(false); onAction('new', node.path + '/'); }}>{t('New file here')}</MenuItem>
        <MenuSep />
        <MenuItem icon={<Trash />} danger onClick={() => { setMenu(false); onAction('delete', node.path, true); }}>{t('Delete folder')}</MenuItem>
      </CodeMenu>
    </div>
  );
}

function Tree({ node, depth, closed, onToggle, ...rest }) {
  return (
    <>
      {[...node.dirs.values()].map(d => {
        const open = !closed.has(d.path);
        return (
          <React.Fragment key={d.path}>
            <FolderRow node={d} depth={depth} open={open} onToggle={onToggle} onAction={rest.onAction} />
            {open && <Tree node={d} depth={depth + 1} closed={closed} onToggle={onToggle} {...rest} />}
          </React.Fragment>
        );
      })}
      {node.files.map(f => (
        <FileRow key={f.path} f={f} depth={depth} selected={rest.active === f.path}
          writing={!!rest.live && rest.live.path === f.path} saving={!!rest.pending && f.path in rest.pending}
          renaming={rest.renaming === f.path} onOpen={rest.onOpen} onAction={rest.onAction} />
      ))}
    </>
  );
}

function ChangeRow({ chatId, change, onOpenFile }) {
  const [open, setOpen] = useState(false);
  const dir = change.path.includes('/') ? change.path.slice(0, change.path.lastIndexOf('/')) : '';
  return (
    <li className={'cx-cv-item' + (open ? ' open' : '')}>
      <div className="cx-cv-head">
        <button type="button" className="cx-cv-toggle" aria-expanded={open} onClick={() => setOpen(o => !o)} data-tip={change.path}>
          <Chevron className={'cx-chev' + (open ? ' down' : '')} />
          <span className="cx-ch-ic"><FileIcon path={change.path} /></span>
          <span className="cx-ch-name">{baseName(change.path)}</span>
          {dir && <span className="cx-ch-dir">{dir}</span>}
          {change.created && <span className="cx-cv-new">{t('New')}</span>}
          <Counts adds={change.adds} dels={change.dels} />
        </button>
        <button type="button" className="cx-ibtn" onClick={() => onOpenFile(change.path)} data-tip={t('Open file')} aria-label={t('Open {name}', { name: baseName(change.path) })}><FileText /></button>
      </div>
      {open && <CodeDiff chatId={chatId} path={change.path} from={change.from} to={change.v} />}
    </li>
  );
}

function ChangesView({ chatId, changes, onOpenFile }) {
  if (!changes.length) {
    return (
      <div className="cx-empty">
        <span className="cx-empty-ic"><ListChecks /></span>
        <span className="cx-empty-title">{t('No changes to show')}</span>
        <span className="cx-empty-text">{t('Files the assistant writes in this session are listed here with their differences.')}</span>
      </div>
    );
  }
  const sum = totals(changes);
  return (
    <div className="cx-cv">
      <div className="cx-cv-sum">{changes.length === 1 ? t('1 file changed') : t('{n} files changed', { n: changes.length })}<Counts adds={sum.adds} dels={sum.dels} /></div>
      <ul>{changes.map(c => <ChangeRow key={c.path} chatId={chatId} change={c} onOpenFile={onOpenFile} />)}</ul>
    </div>
  );
}

function PanelTab({ on, icon, label, count, onSelect, onClose, tip }) {
  return (
    <span className={'cx-tab' + (on ? ' on' : '')}>
      <button type="button" role="tab" aria-selected={on} className="cx-tab-main" onClick={onSelect} data-tip={tip}>
        {icon}<span className="cx-tab-label">{label}</span>{count > 0 && <span className="cx-count">{count}</span>}
      </button>
      {onClose && <button type="button" className="cx-tab-x" onClick={onClose} aria-label={t('Close {name}', { name: label })}><X /></button>}
    </span>
  );
}

export default function CodeFiles({ chatId, files, changes = [], live, pending = {}, busy, focus, projects = [], projectId = null, onFilesChanged, onClose, wide, onToggleWide }) {
  const [view, setView] = useState(FILES_VIEW);
  const [tabs, setTabs] = useState([]);
  const [showTree, setShowTree] = useState(readTreePref);
  const [filter, setFilter] = useState('');
  const [closed, setClosed] = useState(() => new Set());
  const [renaming, setRenaming] = useState(null);
  const [creating, setCreating] = useState(null);
  const uploadRef = useRef(null);
  const dirty = useRef(false);
  const base = '/api/chats/' + chatId;
  const active = view === FILES_VIEW || view === CHANGES_VIEW ? null : view;

  const byPath = useMemo(() => {
    const m = new Map(files.map(f => [f.path, f]));
    for (const p of Object.keys(pending)) if (!m.has(p)) m.set(p, { path: p, ext: extOf(p), v: 0 });
    if (live && live.path && !m.has(live.path)) m.set(live.path, { path: live.path, ext: extOf(live.path), v: 0 });
    return m;
  }, [files, pending, live]);
  const all = useMemo(() => [...byPath.values()], [byPath]);

  const openFile = useCallback((p) => {
    setTabs(list => (list.includes(p) ? list : [...list, p].slice(-MAX_TABS)));
    setView(p);
  }, []);
  const settled = async () => {
    if (!dirty.current) return true;
    const ok = await askConfirm({ title: t('Discard unsaved changes?'), message: t('Your edits to {name} have not been saved.', { name: baseName(active) }), confirm: t('Discard'), danger: true });
    if (ok) dirty.current = false;
    return ok;
  };
  const select = async (next) => {
    if (next === view || !await settled()) return;
    if (next === FILES_VIEW || next === CHANGES_VIEW) setView(next); else openFile(next);
  };
  const closeTab = async (p) => {
    if (p === view && !await settled()) return;
    const at = tabs.indexOf(p);
    const rest = tabs.filter(x => x !== p);
    setTabs(rest);
    if (p === view) setView(rest[Math.min(at, rest.length - 1)] || FILES_VIEW);
  };
  const close = async () => { if (await settled()) onClose(); };
  const selectRef = useRef(select);
  selectRef.current = select;

  useEffect(() => { setView(FILES_VIEW); setTabs([]); setClosed(new Set()); setRenaming(null); setCreating(null); setFilter(''); dirty.current = false; }, [chatId]);
  useEffect(() => { if (focus && focus.path) selectRef.current(focus.path); }, [focus]);
  useEffect(() => {
    setTabs(list => (list.every(p => byPath.has(p)) ? list : list.filter(p => byPath.has(p))));
    setView(v => (v === FILES_VIEW || v === CHANGES_VIEW || byPath.has(v) ? v : FILES_VIEW));
  }, [byPath]);
  useEffect(() => { dirty.current = false; }, [view]);
  const shownPath = active || (live && live.path);
  useEffect(() => {
    if (!shownPath) return;
    setClosed(c => {
      const anc = ancestorDirs(shownPath).filter(d => c.has(d));
      if (!anc.length) return c;
      const next = new Set(c);
      for (const d of anc) next.delete(d);
      return next;
    });
  }, [shownPath]);

  const q = filter.trim().toLowerCase();
  const shown = q ? all.filter(f => f.path.toLowerCase().includes(q)) : all;
  const pathKey = shown.map(f => f.path).join('\n');
  const root = useMemo(() => buildTree(shown, { compact: false }), [pathKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleTree = () => setShowTree(v => { try { localStorage.setItem(TREE_KEY, v ? '0' : '1'); } catch {} return !v; });
  const toggleDir = useCallback((p) => setClosed(c => { const n = new Set(c); if (n.has(p)) n.delete(p); else n.add(p); return n; }), []);
  const apply = (r) => { if (r && Array.isArray(r.files)) onFilesChanged(r.files); };
  const fail = (e) => notify(e?.message || t('Could not change the file.'), { kind: 'warn' });

  async function onAction(kind, path, extra) {
    if (kind === 'rename') { if (busy) { notify(t('Wait for the reply to finish before changing files.')); return; } setRenaming(path); return; }
    if (kind === 'renamed') {
      setRenaming(null);
      const name = String(extra || '').trim();
      if (!name || name === baseName(path)) return;
      const to = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) + name : name;
      try {
        const r = await api.post(base + '/files/rename', { path, to });
        setTabs(list => list.map(p => (p === path ? r.path : p)));
        setView(v => (v === path ? r.path : v));
        apply(r);
      } catch (e) { fail(e); }
      return;
    }
    if (kind === 'download') { window.location.href = base + '/download?path=' + encodeURIComponent(path); return; }
    if (kind === 'copy') { if (await copyText(path)) notify(t('Path copied'), { icon: 'copy' }); return; }
    if (kind === 'new') { setCreating(path || ''); return; }
    if (kind === 'delete') {
      if (busy) { notify(t('Wait for the reply to finish before changing files.')); return; }
      const ok = await askConfirm({
        title: extra ? t('Delete folder {name}?', { name: path }) : t('Delete {name}?', { name: baseName(path) }),
        message: extra ? t('Every file inside it is deleted too. This cannot be undone.') : t('This cannot be undone.'),
        confirm: t('Delete'), danger: true
      });
      if (!ok) return;
      try { apply(await api.del(base + '/files?path=' + encodeURIComponent(path))); } catch (e) { fail(e); }
    }
  }

  async function createFile(raw) {
    setCreating(null);
    const p = String(raw || '').trim();
    if (!p) return;
    try { const r = await api.post(base + '/files/new', { path: p }); apply(r); selectRef.current(r.path); } catch (e) { fail(e); }
  }

  async function upload(e) {
    const list = Array.from(e.target.files || []);
    e.target.value = '';
    if (!list.length) return;
    if (busy) { notify(t('Wait for the reply to finish before changing files.')); return; }
    for (const f of list) {
      try { apply(await api.uploadTo(base + '/files', f)); } catch (err) { fail(err); }
    }
  }

  const onSaved = useCallback((d) => { if (Array.isArray(d?.files)) onFilesChanged(d.files); }, [onFilesChanged]);
  const onDirtyChange = useCallback((d) => { dirty.current = d; }, []);
  const crumbs = active ? active.split('/') : [];
  const empty = all.length === 0;
  const treeVisible = view === FILES_VIEW || (!!active && showTree);

  return (
    <section className={'cx-panel' + (wide ? ' wide' : '')} aria-label={t('Files')}>
      <div className="cx-panel-head">
        <div className="cx-tabs" role="tablist" aria-label={t('Open files')}>
          <PanelTab on={view === CHANGES_VIEW} icon={<ListChecks />} label={t('Changes')} count={changes.length} onSelect={() => select(CHANGES_VIEW)} />
          <PanelTab on={view === FILES_VIEW} icon={<Folder />} label={t('Files')} count={all.length} onSelect={() => select(FILES_VIEW)} />
          {tabs.map(p => (
            <PanelTab key={p} on={view === p} icon={<FileIcon path={p} />} label={baseName(p)} tip={p} onSelect={() => select(p)} onClose={() => closeTab(p)} />
          ))}
        </div>
        <div className="cx-ph-right">
          {active && (
            <Tip label={showTree ? t('Hide file tree') : t('Show file tree')}>
              <button type="button" className={'cx-ibtn cx-tree-btn' + (showTree ? ' on' : '')} onClick={toggleTree}
                aria-label={showTree ? t('Hide file tree') : t('Show file tree')} aria-pressed={showTree}><FolderOpen /></button>
            </Tip>
          )}
          <Tip label={wide ? t('Collapse') : t('Expand')}>
            <button type="button" className="cx-ibtn cx-wide-btn" aria-label={wide ? t('Collapse') : t('Expand')} onClick={onToggleWide}>{wide ? <Collapse /> : <Expand />}</button>
          </Tip>
          <Tip label={t('Close')}>
            <button type="button" className="cx-ibtn" aria-label={t('Close')} onClick={close}><X /></button>
          </Tip>
        </div>
      </div>
      <div className={'cx-panel-body' + (active ? ' viewing' : '')}>
        {view === CHANGES_VIEW && <ChangesView chatId={chatId} changes={changes} onOpenFile={select} />}
        {active && (
          <div className="cx-view">
            <div className="cx-crumbs" data-tip={active}>
              {crumbs.slice(0, -1).map((c, i) => <span key={i} className="cx-crumb dim">{c}<span className="cx-crumb-sep">/</span></span>)}
              <span className="cx-crumb">{crumbs[crumbs.length - 1]}</span>
            </div>
            <MemoViewer key={active} chatId={chatId} path={active}
              liveText={live && live.path === active ? live.content : null}
              liveInfo={live && live.path === active ? live : null}
              committed={files.some(f => f.path === active)}
              fileV={byPath.get(active)?.v || 0}
              pendingText={active in pending ? pending[active] : null}
              editable={!busy} preferPreview={extOf(active) === 'md'}
              onSaved={onSaved} onDirtyChange={onDirtyChange}
              headerExtra={files.some(f => f.path === active) && <SaveToProject saveUrl={base + '/files/save'} path={active} projectId={projectId} projects={projects} />} />
          </div>
        )}
        {treeVisible && (
          <div className="cx-tree-col">
            <div className="cx-tree-bar">
              <label className="cx-tree-search">
                <Search />
                <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={t('Filter files…')} aria-label={t('Filter files…')} spellCheck={false}
                  onKeyDown={(e) => { if (e.key === 'Escape' && filter) { e.preventDefault(); setFilter(''); } else if (e.key === 'Enter' && shown[0]) select(shown[0].path); }} />
              </label>
              <button type="button" className="cx-ibtn" data-tip={t('New file')} aria-label={t('New file')} disabled={busy} onClick={() => onAction('new', '')}><FilePlus /></button>
              <button type="button" className="cx-ibtn" data-tip={t('Upload files')} aria-label={t('Upload files')} disabled={busy} onClick={() => uploadRef.current?.click()}><Upload /></button>
              <a className={'cx-ibtn' + (empty ? ' off' : '')} href={empty ? undefined : base + '/zip'} data-tip={t('Download all')} aria-label={t('Download all')} aria-disabled={empty}><Download /></a>
            </div>
            <div className="cx-tree" role="tree" aria-label={t('Workspace files')}>
              {creating != null && (
                <div className="cx-frow creating" style={{ '--depth': 0 }}>
                  <span className="cx-frow-ic"><FilePlus /></span>
                  <RenameInput initial={creating} onDone={(v) => (v == null ? setCreating(null) : createFile(v))} />
                </div>
              )}
              {empty && creating == null ? (
                <div className="cx-empty">
                  <span className="cx-empty-ic"><Folder /></span>
                  <span className="cx-empty-title">{t('No files yet')}</span>
                  <span className="cx-empty-text">{t('Files the assistant creates or edits appear here as it works.')}</span>
                </div>
              ) : shown.length === 0 && q ? (
                <div className="cx-tree-none">{t('No files match “{q}”.', { q: filter })}</div>
              ) : (
                <Tree node={root} depth={0} closed={closed} onToggle={toggleDir} active={active} live={live} pending={pending}
                  renaming={renaming} onOpen={select} onAction={onAction} />
              )}
            </div>
          </div>
        )}
      </div>
      <input ref={uploadRef} type="file" multiple hidden onChange={upload} />
    </section>
  );
}