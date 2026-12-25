import { fence, joinText } from './text.js';

const SKIPPED_TYPES = new Set(['user_editable_context', 'model_editable_context', 'reasoning_recap']);
const MARKER = /\ue200([a-z_]+)\ue202([^\ue201]*)\ue201/g;
const OLD_CITATION = /【\d+[^】]*†[^】]*】/g;
const PRIVATE_USE = /[\ue000-\uf8ff]/g;

const seconds = (value) => (Number(value) > 0 ? Math.round(Number(value) * 1000) : undefined);

function markerText(_, kind, body) {
  if (kind === 'entity') {
    try { return JSON.parse(body)[1] || ''; } catch { return ''; }
  }
  if (kind !== 'url') return '';
  const [label, url] = body.split('\ue202');
  return /^https?:\/\//.test(url || '') ? `[${label}](${url})` : label;
}

function cleanText(text, references) {
  let out = text;
  for (const ref of Array.isArray(references) ? references : []) {
    const marker = ref?.matched_text;
    if (typeof marker === 'string' && /[\ue200【]/.test(marker)) out = out.replaceAll(marker, () => ref.alt || ref.name || '');
  }
  return out.replace(MARKER, markerText).replace(OLD_CITATION, '').replace(PRIVATE_USE, '');
}

export function fileIdOf(pointer) {
  const m = /file[-_][A-Za-z0-9]+/.exec(String(pointer || '').split('://').pop());
  return m ? m[0] : '';
}

function readParts(message) {
  const { content, metadata } = message;
  const texts = [];
  const files = new Map();
  for (const part of Array.isArray(content.parts) ? content.parts : [content.text]) {
    if (typeof part === 'string') texts.push(part);
    else if (part?.content_type === 'audio_transcription') texts.push(part.text);
    else if (part?.content_type === 'image_asset_pointer') {
      const id = fileIdOf(part.asset_pointer);
      if (id) files.set(id, { id });
    }
  }
  for (const a of Array.isArray(metadata?.attachments) ? metadata.attachments : []) {
    if (a?.id) files.set(a.id, { id: a.id, name: a.name, type: a.mime_type || a.mimeType });
  }
  return { content: cleanText(joinText(texts), metadata?.content_references), files: [...files.values()] };
}

function canvasText(text) {
  try {
    const doc = JSON.parse(text);
    if (typeof doc.content !== 'string') return '';
    const lang = String(doc.type || '').startsWith('code/') ? doc.type.slice('code/'.length) : 'markdown';
    return joinText([doc.name && `**${doc.name}**`, fence(doc.content, lang)]);
  } catch { return ''; }
}

function readAssistant(message) {
  const { content, recipient } = message;
  if (Array.isArray(content.thoughts)) return { reasoning: joinText(content.thoughts.map(t => joinText([t?.summary && `**${t.summary}**`, t?.content]))) };
  if (!recipient || recipient === 'all') return readParts(message);
  const { content: text } = readParts(message);
  if (recipient === 'python') return { content: text && fence(text, 'python') };
  if (recipient.startsWith('canmore.create')) return { content: canvasText(text) };
  return null;
}

function readNode(message) {
  const role = message?.author?.role;
  if (!message?.content || message.metadata?.is_visually_hidden_from_conversation || SKIPPED_TYPES.has(message.content.content_type)) return null;
  let found = null;
  if (role === 'user') found = readParts(message);
  else if (role === 'assistant') found = readAssistant(message);
  else if (role === 'tool') found = { files: readParts(message).files };
  if (!found || !(found.content || found.reasoning || found.files?.length)) return null;
  return { role: role === 'user' ? 'user' : 'assistant', at: seconds(message.create_time), model: message.metadata?.model_slug, content: '', reasoning: '', files: [], ...found };
}

const extendReply = (reply, parent, read) => ({
  id: null, parent_id: parent, role: 'assistant',
  content: joinText([reply?.content, read.content]),
  reasoning: joinText([reply?.reasoning, read.reasoning]),
  files: [...(reply?.files || []), ...read.files],
  model_name: read.model || reply?.model_name || 'ChatGPT',
  created_at: reply?.created_at || read.at
});

function finalLeaf(mapping, id) {
  const seen = new Set();
  let node = mapping[id];
  while (node && !seen.has(node.id)) {
    seen.add(node.id);
    const next = mapping[(node.children || []).at(-1)];
    if (!next) return node.id;
    node = next;
  }
  return null;
}

export function fromChatGpt(conversation) {
  const mapping = conversation?.mapping;
  if (!mapping || typeof mapping !== 'object') return null;
  const messages = [];
  const save = (m) => {
    if (!m.id) {
      m.id = String(messages.length + 1);
      messages.push(m);
    }
    return m.id;
  };
  const leaves = new Map();
  const seen = new Set();
  const stack = Object.values(mapping).filter(n => n && !mapping[n.parent]).map(node => ({ node, parent: null, reply: null })).reverse();
  while (stack.length) {
    const { node, ...place } = stack.pop();
    if (seen.has(node.id)) continue;
    seen.add(node.id);
    let { parent, reply } = place;
    const read = readNode(node.message);
    if (read?.role === 'user') {
      if (reply) parent = save(reply);
      parent = save({ id: null, parent_id: parent, role: 'user', content: read.content, files: read.files, created_at: read.at });
      reply = null;
    } else if (read) reply = extendReply(reply, parent, read);
    const children = (node.children || []).map(id => mapping[id]).filter(Boolean);
    if (!children.length) leaves.set(node.id, reply ? save(reply) : parent);
    for (const child of children.reverse()) stack.push({ node: child, parent, reply });
  }
  if (!messages.length) return null;
  const id = conversation.conversation_id || conversation.id;
  return {
    key: id ? 'chatgpt:' + id : '', title: conversation.title || '', tags: ['ChatGPT'],
    starred: !!conversation.is_starred, archived: !!conversation.is_archived,
    updated_at: seconds(conversation.update_time) || seconds(conversation.create_time),
    active_leaf: leaves.get(finalLeaf(mapping, conversation.current_node)), messages
  };
}