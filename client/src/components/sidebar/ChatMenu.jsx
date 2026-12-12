import { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Trash, Star, Chevron, Box, Folder, Stop, Download, ArchiveIcon, Tag, Users, Plus, X } from '../ui/icons.jsx';
import { t } from '../../i18n.jsx';
import { Skel, SkelMenu } from '../ui/Skeleton.jsx';
import { SubItem } from '../ui/Submenu.jsx';
import { useDismiss } from '../../lib/dismiss.js';
import { useSubmenus } from '../../lib/submenu.js';
import { MAX_TAGS, MAX_TAG_LENGTH, hasTag, toggleTag, renameTag } from '../../lib/chattags.js';

export function ChatMenu({ chat, at, projects = [], projectsReady = true, folders = [], busy = false, anchorRef, allTags = [], onStopChat, onToggleStar, onToggleArchive, onSetTags, onMoveToProject, onMoveToFolder, onShare, onDelete, onClose }) {
  const [pos, setPos] = useState({ ...at, ready: false });
  const sub = useSubmenus();
  const menuRef = useRef(null);
  const [newTag, setNewTag] = useState('');
  const [editing, setEditing] = useState(null);
  const [draft, setDraft] = useState('');
  const [typing, setTyping] = useState(false);
  const tags = chat.tags || [];
  const tagChoices = [...allTags, ...tags.filter(x => !hasTag(allTags, x))];

  useEffect(() => { setPos({ ...at, ready: false }); }, [at]);
  const { lock } = sub;
  useEffect(() => { lock(typing); }, [lock, typing]);

  const stopEditing = () => { setEditing(null); setTyping(false); };

  useDismiss(true, onClose, anchorRef ? [menuRef, anchorRef] : menuRef, { inside: '.cm-flyout' });
  useEffect(() => {
    const onScroll = (e) => {
      if (menuRef.current && menuRef.current.contains(e.target)) return;
      if (anchorRef && anchorRef.current && e.target && typeof e.target.contains === 'function' && e.target.contains(anchorRef.current)) onClose();
    };
    window.addEventListener('resize', onClose);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('resize', onClose);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [anchorRef, onClose]);

  useLayoutEffect(() => {
    if (pos.ready || !menuRef.current) return;
    const pad = 8;
    const mr = menuRef.current.getBoundingClientRect();
    let top = pos.top;
    let left = pos.left;
    if (top + mr.height > window.innerHeight - pad) top = Math.max(pad, pos.anchorTop - mr.height - 6);
    if (top + mr.height > window.innerHeight - pad) top = Math.max(pad, window.innerHeight - mr.height - pad);
    left = Math.min(Math.max(pad, left), window.innerWidth - mr.width - pad);
    setPos(p => ({ ...p, top, left, ready: true }));
  }, [pos]);

  const stop = (fn) => (e) => { e.stopPropagation(); fn(); onClose(); };
  const exportAs = (format) => () => window.open('/api/chats/' + chat.id + '/export?format=' + format, '_blank');

  return createPortal(
    <div className="chat-menu" ref={menuRef} role="menu" aria-label={t('Chat options')}
      style={{ top: pos.top, left: pos.left, visibility: pos.ready ? undefined : 'hidden' }}>
      {busy && onStopChat && (
        <button onClick={stop(() => onStopChat(chat.id))}>
          <Stop style={{ width: 20 }} /> {t('Stop generating')}
        </button>
      )}
      <button onClick={stop(() => onToggleStar(chat.id))}>
        <Star style={{ width: 20 }} /> {chat.starred ? t('Unstar chat') : t('Star chat')}
      </button>
      {onShare && chat.mode !== 'code' && (
        <button onClick={stop(() => onShare(chat))}>
          <Users style={{ width: 20 }} /> {t('Share')}
        </button>
      )}
      {onMoveToProject && chat.mode !== 'code' && (
        <SubItem id="project" sub={sub} wrapClass="cm-sub" flyoutClass="chat-menu cm-flyout"
          trigger={({ onClick }) => (
            <button onClick={onClick}>
              <Box style={{ width: 20 }} /> {t('Add to project')}
              <Chevron style={{ width: 13, marginLeft: 'auto' }} />
            </button>
          )}>
          {chat.projectId && <button onClick={stop(() => onMoveToProject(chat.id, null))}>{t('Remove from project')}</button>}
          {!projectsReady && <Skel when><SkelMenu count={3} /></Skel>}
          {projectsReady && projects.length === 0 && <div className="cm-empty">{t('No projects yet')}</div>}
          {projects.map(p => (
            <button key={p.id} className={p.id === chat.projectId ? 'on' : ''} onClick={stop(() => onMoveToProject(chat.id, p.id))}>
              <Box style={{ width: 15 }} /> {p.name}
            </button>
          ))}
        </SubItem>
      )}
      {onMoveToFolder && chat.mode !== 'code' && (
        <SubItem id="folder" sub={sub} wrapClass="cm-sub" flyoutClass="chat-menu cm-flyout"
          trigger={({ onClick }) => (
            <button onClick={onClick}>
              <Folder style={{ width: 20 }} /> {t('Add to folder')}
              <Chevron style={{ width: 13, marginLeft: 'auto' }} />
            </button>
          )}>
          {chat.folderId && <button onClick={stop(() => onMoveToFolder(chat.id, null))}>{t('Remove from folder')}</button>}
          {folders.length === 0 && <div className="cm-empty">{t('No folders yet')}</div>}
          {folders.map(f => (
            <button key={f.id} className={f.id === chat.folderId ? 'on' : ''} onClick={stop(() => onMoveToFolder(chat.id, f.id))}>
              <Folder style={{ width: 15 }} /> {f.name}
            </button>
          ))}
        </SubItem>
      )}
      {onSetTags && (
        <SubItem id="tags" sub={sub} wrapClass="cm-sub" flyoutClass="chat-menu cm-flyout cm-tags"
          trigger={({ onClick }) => (
            <button onClick={onClick}>
              <Tag style={{ width: 20 }} /> {t('Tags')}
              <Chevron style={{ width: 13, marginLeft: 'auto' }} />
            </button>
          )}>
          {tagChoices.map(tag => {
            if (editing !== null && hasTag([editing], tag)) {
              return (
                <label key={tag} className="cm-tag-add" onClick={(e) => e.stopPropagation()}>
                  <Tag />
                  <input autoFocus value={draft} maxLength={MAX_TAG_LENGTH} aria-label={t('Edit tag')}
                    onFocus={() => setTyping(true)}
                    onBlur={stopEditing}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        stopEditing();
                      } else if (e.key === 'Enter') {
                        e.preventDefault();
                        if (draft.trim()) onSetTags(chat.id, renameTag(tags, editing, draft));
                        stopEditing();
                      }
                    }} />
                </label>
              );
            }
            if (hasTag(tags, tag)) {
              return (
                <div key={tag} className="cm-tag-row">
                  <button role="menuitem" onClick={(e) => { e.stopPropagation(); setEditing(tag); setDraft(tag); }}>
                    <Tag /> <span className="cm-tag-name">{tag}</span>
                  </button>
                  <button className="cm-tag-x" aria-label={t('Remove tag')} data-tip={t('Remove tag')}
                    onClick={(e) => { e.stopPropagation(); onSetTags(chat.id, toggleTag(tags, tag)); }}>
                    <X />
                  </button>
                </div>
              );
            }
            return (
              <button key={tag} role="menuitemcheckbox" aria-checked={false} onClick={(e) => { e.stopPropagation(); onSetTags(chat.id, toggleTag(tags, tag)); }}>
                <Tag /> <span className="cm-tag-name">{tag}</span>
              </button>
            );
          })}
          {tags.length < MAX_TAGS && (
            <label className={`cm-tag-add${tagChoices.length ? ' split' : ''}`} onClick={(e) => e.stopPropagation()}>
              <Plus />
              <input value={newTag} maxLength={MAX_TAG_LENGTH} placeholder={t('New tag')} aria-label={t('New tag')}
                onFocus={() => setTyping(true)}
                onBlur={() => setTyping(false)}
                onChange={(e) => setNewTag(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' || !newTag.trim()) return;
                  e.preventDefault();
                  if (!hasTag(tags, newTag.trim())) onSetTags(chat.id, toggleTag(tags, newTag));
                  setNewTag('');
                }} />
            </label>
          )}
        </SubItem>
      )}
      <SubItem id="export" sub={sub} wrapClass="cm-sub" flyoutClass="chat-menu cm-flyout"
        trigger={({ onClick }) => (
          <button onClick={onClick}>
            <Download style={{ width: 20 }} /> {t('Export as...')}
            <Chevron style={{ width: 13, marginLeft: 'auto' }} />
          </button>
        )}>
        <button onClick={stop(exportAs('json'))}>{t('JSON')}</button>
        <button onClick={stop(exportAs('md'))}>{t('Markdown')}</button>
        <button onClick={stop(exportAs('pdf'))}>{t('PDF')}</button>
      </SubItem>
      {onToggleArchive && (
        <button onClick={stop(() => onToggleArchive(chat.id))}>
          <ArchiveIcon style={{ width: 20 }} /> {chat.archived ? t('Unarchive chat') : t('Archive chat')}
        </button>
      )}
      <button className="danger" onClick={stop(() => onDelete(chat.id))}>
        <Trash style={{ width: 20 }} /> {t('Delete chat')}
      </button>
    </div>, document.body);
}

export function menuAtButton(el) {
  const r = el.getBoundingClientRect();
  return { top: r.bottom + 6, left: r.left, anchorTop: r.top };
}

export function menuAtPointer(e) {
  return { top: e.clientY + 4, left: e.clientX, anchorTop: e.clientY };
}