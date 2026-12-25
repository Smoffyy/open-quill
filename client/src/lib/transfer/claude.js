import { extOf } from '../files.js';
import { fence, joinText } from './text.js';

const DOCUMENTS = new Set(['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf', 'epub']);
const ARTIFACT_LANG = {
  __proto__: null,
  'text/html': 'html', 'text/markdown': 'markdown', 'image/svg+xml': 'svg',
  'application/vnd.ant.react': 'jsx', 'application/vnd.ant.mermaid': 'mermaid'
};

const time = (value) => Date.parse(value) || undefined;

function toolText({ name, input }) {
  if (name === 'artifacts' && typeof input?.content === 'string') {
    return joinText([input.title && `**${input.title}**`, fence(input.content, input.language || ARTIFACT_LANG[input.type])]);
  }
  if (name === 'create_file' && typeof input?.file_text === 'string') {
    return joinText([input.path && `**${input.path}**`, fence(input.file_text, extOf(input.path))]);
  }
  return '';
}

function readFiles(message) {
  const files = [];
  const named = new Set();
  for (const a of Array.isArray(message.attachments) ? message.attachments : []) {
    const name = a?.file_name || 'pasted.txt';
    named.add(name);
    if (!a?.extracted_content) files.push({ name });
    else files.push({ name: DOCUMENTS.has(extOf(name)) ? name + '.txt' : name, type: 'text/plain', text: a.extracted_content });
  }
  for (const f of Array.isArray(message.files) ? message.files : []) {
    if (f?.file_name && !named.has(f.file_name)) files.push({ name: f.file_name });
  }
  return files;
}

function readMessage(message) {
  const blocks = Array.isArray(message.content) && message.content.length ? message.content : [{ type: 'text', text: message.text }];
  const content = [];
  const reasoning = [];
  for (const block of blocks) {
    if (block?.type === 'text') content.push(block.text);
    else if (block?.type === 'thinking') reasoning.push(block.thinking);
    else if (block?.type === 'tool_use') content.push(toolText(block));
  }
  return { content: joinText(content), reasoning: joinText(reasoning), files: readFiles(message) };
}

export function fromClaude(conversation) {
  const list = conversation?.chat_messages;
  if (!Array.isArray(list)) return null;
  const ids = new Set(list.map(m => m?.uuid));
  const tree = list.some(m => m?.parent_message_uuid && ids.has(m.parent_message_uuid));
  const placed = new Map();
  const messages = [];
  let last = null;
  for (const m of list) {
    if (!m) continue;
    const parent = tree ? placed.get(m.parent_message_uuid) || null : last;
    const read = readMessage(m);
    if (!read.content && !read.reasoning && !read.files.length) {
      placed.set(m.uuid, parent);
      continue;
    }
    const id = String(messages.length + 1);
    const role = m.sender === 'assistant' ? 'assistant' : 'user';
    messages.push({ id, parent_id: parent, role, ...read, model_name: role === 'assistant' ? 'Claude' : undefined, created_at: time(m.created_at) });
    placed.set(m.uuid, id);
    last = id;
  }
  if (!messages.length) return null;
  return {
    key: conversation.uuid ? 'claude:' + conversation.uuid : '', title: conversation.name || '', tags: ['Claude'],
    starred: !!conversation.is_starred, updated_at: time(conversation.updated_at),
    active_leaf: placed.get(conversation.current_leaf_message_uuid) || last, messages
  };
}