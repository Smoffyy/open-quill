import { useState, useRef, useEffect } from 'react';
import { t } from '../../i18n.jsx';
import { ChatMenu, menuAtButton } from '../sidebar/ChatMenu.jsx';
import { ChevDown, Menu, Users } from '../ui/icons.jsx';

export default function ChatTopbar({
  lead, label = null, actions, chat, chatId, project, booting = false, projects, busy = false, shared = null,
  allTags, onOpenMenu, onOpenProject, onRename, onStopChat, onToggleStar, onToggleArchive, onSetTags, onMoveToProject, folders, onMoveToFolder, onShare, onDelete
}) {
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState('');
  const [menu, setMenu] = useState(null);
  const caretRef = useRef(null);
  const editing = useRef(false);

  useEffect(() => { setMenu(null); setRenaming(false); editing.current = false; }, [chatId]);

  function startRename() {
    setDraft(chat?.title || '');
    editing.current = true;
    setRenaming(true);
  }
  function finish(save) {
    if (!editing.current) return;
    editing.current = false;
    setRenaming(false);
    if (save) onRename(draft.trim());
  }

  return (
    <div className="topbar">
      {lead}
      <button className="mobile-menu-btn" onClick={onOpenMenu} data-tip={t('Menu')} aria-label={t('Menu')}><Menu style={{ width: 20 }} /></button>
      {label || (renaming ? (
        <span className="chat-rename" data-value={draft + ' '}>
          <input autoFocus size={1} value={draft} aria-label={t('Rename chat')}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => finish(true)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') finish(true);
              else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
            }} />
        </span>
      ) : shared ? (
        <div className="chat-name-wrap">
          <span className="ct-title ct-shared">{shared.title || t('New chat')}</span>
          <span className="shared-tag"><Users aria-hidden="true" /> {t('Shared by {name}', { name: shared.owner })}</span>
        </div>
      ) : (
        <div className="chat-name-wrap">
          {project && (
            <>
              <button className="ct-crumb" onClick={() => onOpenProject(project.id)}>{project.name}</button>
              <span className="ct-sep" aria-hidden="true">/</span>
            </>
          )}
          <button className="chat-name ct-name" disabled={!chatId} data-tip={t('Rename chat')} onClick={startRename}>
            <span className="ct-title">{chat?.title || (booting ? '' : t('New chat'))}</span>
          </button>
          <button className="chat-name ct-caret" ref={caretRef} disabled={!chatId}
            data-tip={t('Chat options')} aria-label={t('Chat options')} aria-haspopup="menu" aria-expanded={!!menu}
            onClick={(e) => { const at = menuAtButton(e.currentTarget); setMenu(m => (m ? null : at)); }}>
            <ChevDown />
          </button>
          {menu && chatId && (
            <ChatMenu
              chat={{ id: chatId, title: chat?.title || t('New chat'), starred: !!chat?.starred, archived: !!chat?.archived, tags: chat?.tags || [], projectId: chat?.projectId || null }}
              at={menu} projects={projects} busy={busy} anchorRef={caretRef} allTags={allTags}
              onStopChat={onStopChat} onToggleStar={onToggleStar} onToggleArchive={onToggleArchive} onSetTags={onSetTags} onMoveToProject={onMoveToProject} folders={folders} onMoveToFolder={onMoveToFolder} onShare={onShare} onDelete={onDelete}
              onClose={() => setMenu(null)} />
          )}
        </div>
      ))}
      {actions}
    </div>
  );
}