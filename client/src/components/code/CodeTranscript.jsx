import React, { useEffect, useMemo, useState } from 'react';
import Markdown, { ReasonSegs, FileRefs } from '../chat/Markdown.jsx';
import ReasoningBlock from '../chat/ReasoningBlock.jsx';
import Weave, { ModelMark } from '../ui/Weave.jsx';
import { useStatusLabel } from '../../lib/status.js';
import LimitNote from '../usage/LimitNote.jsx';
import HiddenTag from '../ui/HiddenTag.jsx';
import ChatError from '../chat/ChatError.jsx';
import { Chevron, Copy, Check, Retry, FileText, CodeTag } from '../ui/icons.jsx';
import { copyText } from '../../lib/clipboard.js';
import { highlight } from '../../lib/hljs.js';
import { baseName, extOf } from '../../lib/artifacts.js';
import { splitTurn, withLive, groupCounts, groupTotals, fileChanges, reversible, changeBar, fileRefMatcher, totals, stepTarget } from '../../lib/codeview.js';
import CodeDiff, { Counts, TextDiff } from './CodeDiff.jsx';
import { t, tk, fmtRelative, fmtDateTime, fmtUnit } from '../../i18n.jsx';
import { safeUrl } from '../../lib/safeurl.js';

const VERBS = {
  __proto__: null,
  bash: [tk('Running'), tk('Ran')],
  create_file: [tk('Creating'), tk('Created')],
  str_replace: [tk('Editing'), tk('Edited')],
  insert_lines: [tk('Editing'), tk('Edited')],
  view: [tk('Reading'), tk('Read')],
  list_files: [tk('Listing files'), tk('Listed files')],
  find: [tk('Finding files'), tk('Found files')],
  search: [tk('Searching'), tk('Searched')],
  delete_file: [tk('Deleting'), tk('Deleted')],
  clear_sandbox: [tk('Clearing sandbox'), tk('Cleared sandbox')],
  move_file: [tk('Moving'), tk('Moved')],
  copy_file: [tk('Copying'), tk('Copied')],
  make_dir: [tk('Creating folder'), tk('Created folder')],
  extract_zip: [tk('Extracting'), tk('Extracted')],
  bundle_zip: [tk('Bundling'), tk('Bundled')],
  web_search: [tk('Searching the web'), tk('Searched the web')],
  todo: [tk('Updating the plan'), tk('Updated the plan')],
  ask_user: [tk('Asking you'), tk('Asked you')]
};

const PHRASES = {
  __proto__: null,
  command: [tk('ran a command'), tk('ran {n} commands')],
  create: [tk('created a file'), tk('created {n} files')],
  edit: [tk('edited a file'), tk('edited {n} files')],
  read: [tk('read a file'), tk('read {n} files')],
  search: [tk('searched the workspace'), tk('searched {n} times')],
  delete: [tk('deleted a file'), tk('deleted {n} files')],
  move: [tk('moved a file'), tk('moved {n} files')],
  zip: [tk('handled an archive'), tk('handled {n} archives')],
  web: [tk('searched the web'), tk('searched the web {n} times')],
  todo: [tk('updated the plan'), tk('updated the plan {n} times')],
  ask: [tk('asked you a question'), tk('asked you {n} questions')],
  tool: [tk('used a tool'), tk('used {n} tools')]
};

const CODE_EXT = new Set(['js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'py', 'rb', 'go', 'rs', 'java', 'kt', 'c', 'h', 'cpp', 'cs', 'php', 'swift', 'sh', 'bash', 'html', 'htm', 'css', 'scss', 'json', 'yml', 'yaml', 'toml', 'sql', 'lua', 'vue', 'xml', 'svg']);
const FILE_TOOLS = new Set(['create_file', 'str_replace', 'insert_lines', 'view', 'move_file', 'copy_file']);

function verbOf(call, done) {
  const v = VERBS[call.tool];
  if (v) return t(v[done ? 1 : 0]);
  const name = String(call.tool || '').replace(/^mcp_[^_]+_/, '').replace(/_/g, ' ');
  return done ? t('Used {name}', { name }) : t('Using {name}', { name });
}

function summaryOf(items) {
  const text = groupCounts(items).list.map(({ kind, n }) => t(PHRASES[kind][n === 1 ? 0 : 1], { n })).join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function callTitle(call, done) {
  if (call.tool === 'bash' && call.description) return call.description;
  const target = stepTarget(call);
  return verbOf(call, done) + (target ? ' ' + target : '');
}

function Elapsed({ since }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const total = Math.max(0, Math.floor((now - since) / 1000));
  const minutes = Math.floor(total / 60);
  return <span className="cx-elapsed">{(minutes ? fmtUnit(minutes, 'minute') + ' ' : '') + fmtUnit(total % 60, 'second')}</span>;
}

export function CodeMark({ icon, state, className }) {
  return icon ? <ModelMark src={icon} state={state} className={className} /> : <Weave state={state} className={className} />;
}

export function FileIcon({ path }) {
  return CODE_EXT.has(extOf(path)) ? <CodeTag /> : <FileText />;
}

function openPathOf(call) {
  if (call.tool === 'move_file' || call.tool === 'copy_file') return call.new_path || null;
  return FILE_TOOLS.has(call.tool) ? call.path || null : null;
}

function StepTitle({ call, done, onOpenFile }) {
  if (call.tool === 'bash' && call.description) return <span className="cx-step-title"><span className="cx-target">{call.description}</span></span>;
  const target = stepTarget(call);
  const open = done ? openPathOf(call) : null;
  return (
    <span className="cx-step-title">
      <span className="cx-verb">{verbOf(call, done)}</span>
      {target && (call.tool === 'bash'
        ? <code className="cx-target mono">{target}</code>
        : open
          ? <span className="cx-target link" role="link" tabIndex={0} data-tip={target}
              onClick={(e) => { e.stopPropagation(); onOpenFile(open); }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); onOpenFile(open); } }}>{target}</span>
          : <span className="cx-target" data-tip={target}>{target}</span>)}
    </span>
  );
}

function BashBody({ call, result }) {
  const html = useMemo(() => highlight(call.cmd || '', 'bash', { auto: false }), [call.cmd]);
  const out = result ? String(result.output || '').replace(/\u001b\[[0-9;]*m/g, '').replace(/\n+$/, '') : '';
  return (
    <>
      <pre className="cx-cmd"><span className="cx-prompt">$</span> <code className="hljs" dangerouslySetInnerHTML={{ __html: html }} /></pre>
      {result && (out ? <pre className="cx-out">{out}</pre> : <div className="cx-out muted">{t('No output')}</div>)}
      {result && result.exit != null && result.exit !== 0 && <div className="cx-out err">{t('exit {code}', { code: result.exit })}</div>}
    </>
  );
}

function ListBody({ result }) {
  const rows = (result.matches || result.files || []).slice(0, 60).map(m => (typeof m === 'string' ? m
    : m.path ? (m.line != null ? m.path + ':' + m.line + (m.text ? '  ' + m.text : '') : m.path) : JSON.stringify(m)));
  if (!rows.length) return <div className="cx-out muted">{t('No matches')}</div>;
  return <pre className="cx-out">{rows.join('\n')}</pre>;
}

const WRITE_TOOLS = new Set(['create_file', 'str_replace', 'insert_lines']);
const LIVE_LINES = 14;

function savedEdit(call, result) {
  if (call.tool === 'str_replace') return call.new_str == null ? null : { before: call.old_str, after: call.new_str };
  if (call.content == null || (call.tool === 'create_file' && !result.created && result.v > 1)) return null;
  return { before: '', after: call.content };
}

function PlanSteps({ items }) {
  return (
    <ul className="cx-todo">
      {items.map((it, i) => <li key={i} className={it.status}>{it.status === 'completed' && <Check />}<span>{it.content}</span></li>)}
    </ul>
  );
}

function hasBody(call, result, writing) {
  if (!result) return writing || (call.tool === 'bash' && !!call.cmd);
  if (result.ok === false) return true;
  if (call.tool === 'bash') return true;
  if (WRITE_TOOLS.has(call.tool)) return !result.unchanged;
  if (call.tool === 'todo') return Array.isArray(result.items) && result.items.length > 0;
  if (call.tool === 'ask_user') return !!result.answer;
  if (call.tool === 'search' || call.tool === 'find' || call.tool === 'list_files') return !!(result.matches || result.files);
  if (call.tool === 'web_search') return !!(result.results && result.results.length);
  return false;
}

function StepBody({ call, result, chatId, writing }) {
  if (writing) return <pre className="cx-out live">{writing.split('\n').slice(-LIVE_LINES).join('\n')}</pre>;
  if (call.tool === 'bash') return <BashBody call={call} result={result} />;
  if (result && result.ok === false) return <div className="cx-out err">{result.error || t('Error')}</div>;
  if (WRITE_TOOLS.has(call.tool)) {
    const edit = savedEdit(call, result);
    if (!edit) return <CodeDiff chatId={chatId} path={result.path || call.path} from={result.created ? 0 : Math.max(0, (result.v || 0) - 1)} to={result.v || 0} />;
    return (
      <>
        <TextDiff before={edit.before} after={edit.after} />
        {call.clipped && <div className="cx-out muted">{t('Only the first part is shown here. Open the file to see all of it.')}</div>}
      </>
    );
  }
  if (call.tool === 'todo') return <PlanSteps items={result.items} />;
  if (call.tool === 'ask_user') return <div className="cx-answer">{result.answer}</div>;
  if (call.tool === 'web_search') {
    return (
      <div className="cx-links">
        {result.results.map((r, i) => <a key={i} href={safeUrl(r.url) || undefined} target="_blank" rel="noopener noreferrer">{r.title || r.url}</a>)}
      </div>
    );
  }
  return <ListBody result={result} />;
}

function Step({ item, chatId, verbose, liveFile, onOpenFile }) {
  const { call, result } = item;
  const [picked, setPicked] = useState(null);
  const done = !!result;
  const writing = !done && liveFile && liveFile.path === call.path ? liveFile.content : '';
  const stored = !done || !WRITE_TOOLS.has(call.tool) || result.ok === false || !!savedEdit(call, result);
  const open = picked ?? (verbose && stored);
  const toggle = () => setPicked(!open);
  const failed = done && result.ok === false;
  const body = hasBody(call, result, !!writing);
  const counts = done && !failed && (result.adds || result.dels) ? <Counts adds={result.adds} dels={result.dels} /> : null;
  return (
    <div className={'cx-step' + (open ? ' open' : '') + (failed ? ' err' : '') + (done ? '' : ' live')}>
      <div className={'cx-step-head' + (body ? ' toggles' : '')} role={body ? 'button' : undefined} tabIndex={body ? 0 : undefined}
        aria-expanded={body ? open : undefined}
        onClick={body ? toggle : undefined}
        onKeyDown={body ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } } : undefined}>
        {item.hidden && <HiddenTag />}
        <StepTitle call={call} done={done} onOpenFile={onOpenFile} />
        {failed && <span className="cx-fail">{t('Failed')}</span>}
        {counts}
        {body && <Chevron className="cx-chev" />}
        {!done && <span className="cx-spin" aria-hidden="true" />}
      </div>
      {open && body && <div className="cx-step-body"><StepBody call={call} result={result} chatId={chatId} writing={writing} /></div>}
    </div>
  );
}

function ToolGroup({ items, chatId, live, verbose, liveFile, onOpenFile }) {
  const [picked, setPicked] = useState(null);
  const open = picked ?? verbose;
  const pending = live ? items.find(it => !it.result) : null;
  const single = items.length === 1 ? items[0] : null;
  const { failed } = groupCounts(items);
  const sum = groupTotals(items);
  const steps = (
    <div className="cx-steps">
      {items.map((it, i) => <Step key={i} item={it} chatId={chatId} verbose={verbose} liveFile={live ? liveFile : null} onOpenFile={onOpenFile} />)}
    </div>
  );
  if (single && verbose) return steps;
  return (
    <div className={'cx-group' + (open ? ' open' : '')}>
      <button type="button" className="cx-group-head" aria-expanded={open} onClick={() => setPicked(!open)}>
        <span className={'cx-group-label' + (pending ? ' shimmer' : '')}>
          {pending ? callTitle(pending.call, false) : single ? callTitle(single.call, true) : summaryOf(items)}
        </span>
        {!pending && failed > 0 && <span className="cx-fail">{single ? t('Failed') : t('{n} failed', { n: failed })}</span>}
        {!pending && <Counts adds={sum.adds} dels={sum.dels} />}
        <Chevron className="cx-chev" />
      </button>
      {open && steps}
    </div>
  );
}

const CHANGES_SHOWN = 3;

function changesTitle(changes) {
  const n = changes.length;
  if (changes.every(c => c.created)) return n === 1 ? t('Created a file') : t('Created {n} files', { n });
  if (changes.some(c => c.created)) return t('Changed {n} files', { n });
  return n === 1 ? t('Edited a file') : t('Edited {n} files', { n });
}

function ChangesCard({ changes, undone, onOpenFile, onUndo }) {
  const [all, setAll] = useState(false);
  const sum = totals(changes);
  const most = Math.max(...changes.map(c => c.adds + c.dels));
  const extra = changes.length > CHANGES_SHOWN + 1 ? changes.length - CHANGES_SHOWN : 0;
  const shown = extra && !all ? changes.slice(0, CHANGES_SHOWN) : changes;
  return (
    <div className={'cx-changes' + (undone ? ' undone' : '')}>
      <div className="cx-ch-head">
        <span>{changesTitle(changes)}</span>
        <Counts adds={sum.adds} dels={sum.dels} />
        {undone ? <span className="cx-ch-undone">{t('Undone')}</span>
          : onUndo && <button type="button" className="cx-ch-undo" onClick={onUndo}>{t('Undo')}</button>}
      </div>
      {!undone && (
        <ul>
          {shown.map(c => {
            const bar = changeBar(c, most);
            return (
              <li key={c.path}>
                <button type="button" className="cx-ch-row" onClick={() => onOpenFile(c.path)} data-tip={c.path}>
                  <span className="cx-ch-ic"><FileIcon path={c.path} /></span>
                  <span className="cx-ch-name">{baseName(c.path)}</span>
                  <Counts adds={c.adds} dels={c.dels} />
                  <span className="cx-ch-bar" aria-hidden="true">
                    <span className="add" style={{ width: bar.add }} /><span className="del" style={{ width: bar.del }} />
                  </span>
                </button>
              </li>
            );
          })}
          {extra > 0 && (
            <li><button type="button" className="cx-ch-row more" aria-expanded={all} onClick={() => setAll(a => !a)}>{all ? t('Show less') : t('Show {n} more', { n: extra })}</button></li>
          )}
        </ul>
      )}
    </div>
  );
}

function TurnActions({ msg, onRetry, onContinue }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    const clean = (msg.content || '').replace(/\[\[OQ(?:R:[A-Za-z0-9+/=]+|T:\d+)\]\]/g, '').replace(/\n{3,}/g, '\n\n').trim();
    if (await copyText(clean)) { setCopied(true); setTimeout(() => setCopied(false), 1400); }
  };
  return (
    <div className="cx-actions">
      <button type="button" className="cx-act" onClick={copy} aria-label={copied ? t('Copied') : t('Copy')} data-tip={copied ? t('Copied') : t('Copy')}>{copied ? <Check /> : <Copy />}</button>
      {onRetry && <button type="button" className="cx-act" onClick={() => onRetry(msg.id)} aria-label={t('Retry')} data-tip={t('Retry')}><Retry /></button>}
      {onContinue && (
        <button type="button" className="cx-act wide" onClick={() => onContinue(msg.id)} data-tip={t('Pick up where this reply stopped')}>
          <Retry />{t('Continue')}
        </button>
      )}
      {msg.created_at && <span className="cx-time" data-tip={fmtDateTime(msg.created_at)}>{fmtRelative(msg.created_at)}</span>}
    </div>
  );
}

const AssistantTurn = React.memo(function AssistantTurn({ msg, streaming, liveCalls, phase, status, statusDelay, modelIcon, chatId, verbose, liveFile, onOpenFile, onRetry, onContinue, onUndo }) {
  const statusInfo = useStatusLabel(streaming ? status : null, statusDelay);
  const parts = useMemo(() => withLive(splitTurn(msg.content), streaming ? liveCalls : null), [msg.content, streaming, liveCalls]);
  const changes = useMemo(() => (streaming ? [] : fileChanges(parts)), [parts, streaming]);
  const tail = parts[parts.length - 1];
  const acting = streaming && tail?.kind === 'tools' && tail.items.some(it => !it.result);
  const segs = Array.isArray(msg.reasoningSegs) ? msg.reasoningSegs : null;
  const tailIsMarker = !!segs && /\[\[OQT:\d+\]\]\s*$/.test(msg.content || '');
  const segCtx = useMemo(() => (segs ? { segs, segMs: msg.reasoningSegMs || null, live: !!(streaming && tailIsMarker) } : null),
    [segs, msg.reasoningSegMs, streaming, tailIsMarker]);
  return (
    <div className={'cx-turn' + (streaming ? ' live' : '')} data-mid={msg.id} role="article" aria-label={t('Assistant message')}>
      {msg.reasoning && <ReasoningBlock text={msg.reasoning} live={streaming && phase === 'thinking' && !(segs && segs.length)} durationMs={msg.reasoningMs || 0} />}
      <ReasonSegs.Provider value={segCtx}>
        {parts.map((p, i) => (p.kind === 'text'
          ? <div className="cx-prose" key={'t' + i}><Markdown streaming={streaming && i === parts.length - 1}>{p.text}</Markdown></div>
          : <ToolGroup key={'g' + i} items={p.items} chatId={chatId} live={streaming && i === parts.length - 1} verbose={verbose} liveFile={liveFile} onOpenFile={onOpenFile} />))}
      </ReasonSegs.Provider>
      {streaming && (
        <div className="cx-working">
          <CodeMark icon={modelIcon} className="cx-working-mark" state={phase === 'thinking' ? 'thinking' : 'generating'} />
          {!acting && (
            <span className="shimmer" data-tip={statusInfo.show ? statusInfo.detail || undefined : undefined}>
              {statusInfo.show ? statusInfo.label : phase === 'thinking' ? t('Thinking…') : t('Working…')}
            </span>
          )}
          {msg.startedAt && <Elapsed since={msg.startedAt} />}
        </div>
      )}
      {changes.length > 0 && <ChangesCard changes={changes} undone={!!msg.filesUndone} onOpenFile={onOpenFile} onUndo={onUndo && reversible(parts, changes) ? () => onUndo(msg.id, changes) : null} />}
      {!streaming && msg.limitHit && <LimitNote hit={msg.limitHit} />}
      {!streaming && msg.content && <TurnActions msg={msg} onRetry={onRetry} onContinue={onContinue} />}
    </div>
  );
});

function UserTurn({ msg }) {
  const atts = msg.attachments || [];
  return (
    <div className={'msg user cx-user' + (msg._enter ? ' enter' : '')} data-mid={msg.id} role="article" aria-label={t('Your message')}>
      <div className="cx-user-col">
        {atts.length > 0 && (
          <div className="cx-user-atts">
            {atts.map((a, i) => <span key={i} className="cx-att"><FileText />{a.name}</span>)}
          </div>
        )}
        {msg.content && <div className="cx-bubble">{msg.content}</div>}
      </div>
    </div>
  );
}

export default function CodeTranscript({ messages, live, liveCalls, phase, status, statusDelay, modelIcon, chatId, files, verbose = true, liveFile = null, onOpenFile, onRetry, onContinue, onUndo, onDismissFailure }) {
  const pathKey = (files || []).map(f => f.path).join('\n');
  const refs = useMemo(() => ({ match: fileRefMatcher(pathKey ? pathKey.split('\n') : []), open: onOpenFile }), [pathKey, onOpenFile]);
  const list = live ? [...messages.filter(m => m.id !== live.id), live] : messages;
  const last = list[list.length - 1];
  const turnOf = (m) => (m.role === 'user'
    ? <UserTurn msg={m} />
    : <AssistantTurn msg={m} streaming={!!m._streaming} liveCalls={m._streaming ? liveCalls : null}
        phase={m._streaming ? phase : 'static'} status={m._streaming ? status : null} statusDelay={statusDelay} modelIcon={modelIcon}
        chatId={chatId} verbose={verbose} liveFile={m._streaming ? liveFile : null} onOpenFile={onOpenFile} onRetry={m._streaming ? null : onRetry}
        onContinue={!live && m === last && m.truncated ? onContinue : null}
        onUndo={!live && m === last ? onUndo : null} />);
  const turns = list.map(m => (
    <React.Fragment key={m._k || m.id}>
      {turnOf(m)}
      {m.failure && <ChatError {...m.failure} onDismiss={() => onDismissFailure(m.id)} />}
    </React.Fragment>
  ));
  return <FileRefs.Provider value={refs}>{turns}</FileRefs.Provider>;
}