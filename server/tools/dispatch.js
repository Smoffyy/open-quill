import { db, now } from '../db.js';
import * as sandbox from '../sandbox.js';
import * as websearch from './websearch.js';
import * as referenceFiles from '../lib/files/referencefiles.js';
import * as workspaceSkills from '../lib/skills/workspaceskills.js';
import * as mcp from '../lib/mcp/index.js';
import { can } from '../lib/authz/effective.js';
import { toolFailure } from '../lib/core/failures.js';
import { commandAccess } from '../lib/authz/commands.js';
import { runCalculator, formatCalculatorResult } from './calculator.js';
import { runTodo } from './todo.js';
import { runAskUser, formatAskUser } from './askuser.js';
import { runConsult, formatConsult } from './consult.js';
import { changeMemory, memoryToolResult } from '../lib/members/memory.js';
import { runRecall, formatRecallResult, recallPayload } from '../lib/context/recall.js';
import { ARTIFACT_TOOLS, runArtifactTool, artifactPayload, formatArtifactResult } from '../lib/files/artifacts.js';
import { PROJECT_TOOLS, runProjectTool, projectPayload, formatProjectResult } from '../lib/projects/projecttools.js';
import { runChatSearchTool, formatChatSearchResult, chatSearchPayload } from '../lib/chats/search.js';
import { resultPayload, formatToolResult } from '../sandbox/results.js';
import { resolveToolName, nearestTool, SANDBOX_READONLY } from './aliases.js';

const ERROR_CHARS = 400;
const PLAN_MODE_ERROR = 'Plan mode is on, so the workspace is read-only. Finish the plan and let the user switch modes before changing files.';
const NO_COMMANDS_ERROR = 'Commands cannot run for this account on this server. Work with the file tools, and tell the user how to run the code themselves.';
const STOPPED_ERROR = 'Stopped by the user before this call finished.';
const REVOKED_ERROR = 'This tool is no longer allowed for this account.';
const TOOL_FAILED = 'The tool stopped because of a problem on the server.';

export const outcome = (payload, formatted, extra = {}) => ({ payload, formatted, hide: false, images: [], ...extra });

export function failure(tool, error) {
  return outcome({ ok: false, error }, `${tool} → ERROR: ${error}`);
}

const named = (...names) => (call) => names.includes(call.tool);

const TOOLS = [
  {
    match: named('end_conversation'),
    on: f => f.endChatOn,
    run(call, ctx) {
      const reason = String(call.reason || '').trim().slice(0, 500);
      db.chats.update(ctx.chat.id, { ended: 1, ended_at: now(), ended_reason: reason });
      return outcome({ ok: true, ended: true }, 'end_conversation → The conversation has been permanently ended. Do not produce any further tool calls; finish your reply now.', { ended: true });
    }
  },
  {
    match: named('chat_search', 'chat_view'),
    on: f => f.chatSearchOn,
    permission: 'tools.chat_search',
    run(call, ctx) {
      const r = runChatSearchTool(ctx.chat.user_id, ctx.chat.id, call);
      return outcome(chatSearchPayload(call, r), formatChatSearchResult(call, r));
    }
  },
  {
    match: call => ARTIFACT_TOOLS.has(call.tool),
    on: f => f.artifactsOn,
    run(call, ctx) {
      const r = runArtifactTool(ctx.chat.id, call);
      if (r.ok && call.tool !== 'artifact_read' && !r.unchanged) ctx.artifactsChanged();
      return outcome(artifactPayload(call, r), formatArtifactResult(call, r));
    }
  },
  {
    match: call => PROJECT_TOOLS.has(call.tool),
    on: f => f.projectOn,
    async run(call, ctx) {
      const r = await runProjectTool(ctx.chat, call);
      if (r.ok && call.tool === 'project_notes') ctx.refreshSystem();
      return outcome(projectPayload(call, r), formatProjectResult(call, r));
    }
  },
  {
    match: named('recall'),
    on: f => f.recallOn,
    run(call, ctx) {
      const r = runRecall(ctx.chat.id, call, { vision: !!ctx.model.has_vision });
      return outcome(recallPayload(r), formatRecallResult(call, r), { images: r.images || [] });
    }
  },
  {
    match: named('memory'),
    on: f => f.memoryOn,
    permission: 'tools.memory',
    run(call, ctx) {
      const r = changeMemory(ctx.chat.user_id, { action: call.action, id: call.id, text: call.text, source: 'assistant' });
      const { payload, formatted } = memoryToolResult(call, r);
      return outcome(payload, formatted);
    }
  },
  {
    match: named('calculator'),
    on: f => f.calculatorOn,
    run(call) {
      const r = runCalculator(call);
      return outcome(r, formatCalculatorResult(r));
    }
  },
  {
    match: named('todo'),
    on: f => f.todoOn,
    run(call) {
      const { payload, formatted } = runTodo(call);
      return outcome(payload, formatted);
    }
  },
  {
    match: named('ask_user'),
    on: f => f.askUserOn,
    ownsStop: true,
    async run(call, ctx) {
      const r = runAskUser(call);
      if (!r.ok) return outcome(r, formatAskUser(r));
      const a = await ctx.ask({ question: r.question, options: r.options, multiple: r.multiple });
      const payload = { ...r, answer: a.answer || '', skipped: !!a.skipped, stopped: !!a.stopped, timedOut: !!a.timedOut };
      return outcome(payload, formatAskUser(payload));
    }
  },
  {
    match: named('consult_model'),
    on: f => f.consultOn,
    permission: 'tools.consult',
    async run(call, ctx) {
      const r = await runConsult({ model: ctx.model, targets: ctx.flags.consultWith, call, chatId: ctx.chat.id, userId: ctx.chat.user_id, client: ctx.client, signal: ctx.stopSignal });
      return outcome(r, formatConsult(r));
    }
  },
  {
    match: named('skill_view'),
    on: f => f.skillsOn,
    run(call, ctx) {
      const r = workspaceSkills.execTool(call, ctx.flags.userSkills);
      return outcome(workspaceSkills.resultPayload(call, r), workspaceSkills.formatResult(call, r));
    }
  },
  {
    match: (call, ctx) => mcp.isMcpTool(call.tool, ctx.flags.mcpUser, ctx.mcpScope),
    on: f => f.mcpOn,
    async run(call, ctx) {
      const refused = await approveMcp(call, ctx, ctx.mcpScope);
      if (refused) return refused;
      const r = await mcp.execTool(call, ctx.flags.mcpUser, ctx.mcpScope);
      return outcome(mcp.resultPayload(call, r), mcp.formatResult(call, r), { images: r.images || [] });
    }
  },
  {
    match: named('web_search'),
    on: f => f.webSearchOn,
    permission: 'tools.web_search',
    async run(call, ctx) {
      const r = await websearch.runWebSearch(call, ctx.stopSignal, ctx.owner);
      return outcome(websearch.webSearchResultPayload(call, r), websearch.formatWebSearchResult(call, r));
    }
  },
  {
    match: named('mb_view', 'mb_search'),
    on: f => f.membankOn,
    permission: 'tools.reference_files',
    run(call, ctx) {
      const r = referenceFiles.execTool(call);
      return outcome(referenceFiles.resultPayload(call, r), referenceFiles.formatResult(call, r), { hide: ctx.hideReferenceCalls });
    }
  },
  {
    match: call => !!resolveToolName(call.tool, true),
    on: f => f.sandboxOn,
    permission: 'code.use',
    async run(call, ctx) {
      const tool = resolveToolName(call.tool, true);
      if (ctx.flags.planMode && !SANDBOX_READONLY.has(tool)) return failure(call.tool, PLAN_MODE_ERROR);
      const commands = tool === 'bash' ? commandAccess(ctx.owner) : 'off';
      if (tool === 'bash' && commands === 'off') return failure(call.tool, NO_COMMANDS_ERROR);
      const r = await sandbox.execTool(ctx.space, call, ctx.sandboxCap, ctx.stopSignal, { commands, userId: ctx.owner.id });
      return outcome(resultPayload(call, r), formatToolResult(call, r));
    }
  }
];

async function approveMcp(call, ctx, scope) {
  const info = mcp.toolInfo(call.tool, ctx.flags.mcpUser, scope);
  if (!info || info.mode !== 'ask') return null;
  const granted = (db.chats.byId(ctx.chat.id) || ctx.chat).mcp_allowed_tools || [];
  if (granted.includes(call.tool)) return null;
  const refuse = (error) => {
    const r = { ok: false, tool: call.tool, server: info.server.name, error };
    return outcome(mcp.resultPayload(call, r), mcp.formatResult(call, r));
  };
  if (!ctx.flags.mcpAsk) return refuse('This tool needs the user to approve each call, and nobody is here to approve it. Do not retry it in this run.');
  const args = JSON.stringify(mcp.callArguments(call), null, 2) || '{}';
  const approval = { server: info.server.name, tool: info.tool.annotations?.title || info.tool.name, name: call.tool, args: args.length > 2000 ? args.slice(0, 2000) + '…' : args };
  const a = await ctx.ask({ approval });
  if (a.answer === 'allow') return null;
  if (a.answer === 'allow_chat') {
    ctx.chat.mcp_allowed_tools = [...granted, call.tool].slice(-100);
    db.chats.update(ctx.chat.id, { mcp_allowed_tools: ctx.chat.mcp_allowed_tools });
    return null;
  }
  if (a.stopped) return refuse('The user stopped the reply instead of approving this call.');
  if (a.timedOut) return refuse('Nobody approved this call in time, so it did not run.');
  const said = a.answer && a.answer !== 'deny' ? ` They said: ${a.answer}` : '';
  return refuse(`The user declined this call, so it did not run.${said}`);
}

export function resolveCall(call, offered, sandboxOn) {
  if (!call.tool || offered.has(call.tool)) return call;
  const bare = call.tool.replace(/^functions\./, '');
  const lower = bare.toLowerCase();
  const direct = [...offered].find(name => name.toLowerCase() === lower);
  if (direct) call.tool = direct;
  else if (sandboxOn) {
    const canon = resolveToolName(bare, true);
    if (canon && offered.has(canon)) call.tool = canon;
  }
  return call;
}

export function unknownTool(call, offered) {
  const names = [...offered];
  const guess = names.length ? nearestTool(call.tool, names) : null;
  const hint = guess ? ` Did you mean "${guess}"?` : '';
  return failure(call.tool, `There is no tool called "${call.tool}" in this conversation.${hint} The tools you can call are: ${names.join(', ') || 'none'}. Use one of those exact names, or answer without tools.`);
}

export function changesFiles(tool, sandboxOn) {
  if (!sandboxOn) return false;
  const canon = resolveToolName(tool, true);
  return !!canon && !SANDBOX_READONLY.has(canon);
}

function untilStopped(work, signal) {
  if (!signal) return work;
  return new Promise((resolve, reject) => {
    const onStop = () => resolve(null);
    signal.addEventListener('abort', onStop, { once: true });
    work.then(
      (value) => { signal.removeEventListener('abort', onStop); resolve(value); },
      (err) => { signal.removeEventListener('abort', onStop); reject(err); }
    );
  });
}

export async function runTool(call, turn) {
  const owner = db.users.byId(turn.chat.user_id);
  const ctx = { ...turn, owner, mcpScope: mcp.scopeFor(owner, turn.flags.mcpScope?.off) };
  const entry = TOOLS.find(t => t.on(ctx.flags) && t.match(call, ctx));
  if (!entry) return null;
  if (entry.permission && !can(owner, entry.permission)) return failure(call.tool, REVOKED_ERROR);
  if (!entry.ownsStop && ctx.stopSignal?.aborted) return failure(call.tool, STOPPED_ERROR);
  try {
    const work = Promise.resolve().then(() => entry.run(call, ctx));
    const result = await (entry.ownsStop ? work : untilStopped(work, ctx.stopSignal));
    return result || failure(call.tool, STOPPED_ERROR);
  } catch (e) {
    if (ctx.stopSignal?.aborted) return failure(call.tool, STOPPED_ERROR);
    console.error('[tool]', call.tool, e);
    return failure(call.tool, e?.status ? e.message : toolFailure(e, owner, TOOL_FAILED).slice(0, ERROR_CHARS));
  }
}