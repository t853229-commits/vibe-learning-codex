import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawnCodex, codexEnvironment } from './platform.mjs';
import { disabledFeatures } from './app-server-home.mjs';

export function codexArgs({ tools = 'none', model, effort = 'medium', webSearch = 'disabled' } = {}) {
  const args = ['exec', '--json', '--ephemeral', '--ignore-user-config', '--skip-git-repo-check',
    '--color', 'never', '--sandbox', 'read-only',
    '--config', 'approval_policy="never"', '--config', 'project_doc_max_bytes=0',
    '--config', 'agents.enabled=false', '--config', 'mcp_servers={}',
    ...disabledFeatures.flatMap(f=>['--disable',f]), '--enable', 'skip_host_skill_discovery'];
  if (!['low', 'medium', 'high', 'xhigh'].includes(effort)) throw new Error('VIBE_LEARNING_EFFORT must be low, medium, high or xhigh');
  if (!['disabled', 'cached'].includes(webSearch)) throw new Error('VIBE_LEARNING_WEB_SEARCH must be disabled or cached');
  args.push('--config', 'model_reasoning_effort=' + JSON.stringify(effort),
    '--config', 'web_search=' + JSON.stringify(tools === 'none' ? 'disabled' : webSearch));
  if (model) args.push('--model', model);
  args.push('-');
  return args;
}

export function errorCode(msg) {
  const s = String(msg ?? '');
  if (/not logged in|log ?in|auth|credential|api key|401/i.test(s)) return 'session_expired';
  if (/ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|fetch failed|network|socket hang up|timed? ?out/i.test(s)) return 'network';
  if (/rate.?limit|usage limit|limit reached|overloaded|429|529/i.test(s)) return 'rate_limited';
  if (/prompt is too long|too long|context length/i.test(s)) return 'prompt_too_large';
  return 'upstream_error';
}

// Do not run in the learner's project or load personal/project configuration.
// The browser sends all materials in the prompt; no local file tools are exposed.
export const SYSTEM = '你是在学习网页里当导师的 AI。严格按照用户消息中的回答格式，返回规定的 JSON 或逐行 JSON，不要代码围栏。只使用消息给出的资料和可用的联网搜索，不读写电脑文件，不运行命令。没有看到的代码或资料不能声称已查阅。';

export function startCodex({ prompt, cwd, tools, onDelta = () => {}, onStatus = () => {} }) {
  let child, scratch;
  const model = process.env.VIBE_LEARNING_MODEL || '';
  const effort = process.env.VIBE_LEARNING_EFFORT || 'medium';
  const env = codexEnvironment(process.env);
  const cleanup = () => {
    if (scratch) { try { fs.rmdirSync(scratch); } catch { /* never recursively delete an agent directory */ } }
  };
  try {
    const args = codexArgs({tools, model, effort, webSearch: process.env.VIBE_LEARNING_WEB_SEARCH || 'disabled'});
    scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'vibe-learning-codex-'));
    child = spawnCodex(args, { cwd: scratch, env, stdio: ['pipe', 'pipe', 'pipe'] });
  } catch (e) {
    cleanup();
    return { done: Promise.resolve({ error: e.code === 'ENOENT' ? 'no_cli' : 'upstream_error', message: e.message, text: '' }), kill() {} };
  }
  let text = '', stderr = '', failure = '', completed = false, over = false;
  let settle;
  const done = new Promise(r => { settle = r; });
  const finish = o => { if (!over) { over = true; clearTimeout(timer); settle(o); } };
  const kill = (reason = 'cancelled') => {
    if (over) return;
    finish({ error: reason, text });
    // The platform prefers the native binary, avoiding an orphan npm-wrapper child.
    try { child.kill('SIGTERM'); } catch {}
  };
  const timer = setTimeout(() => kill('network'), 300000);
  timer.unref?.();
  child.on('error', e => { cleanup(); finish({ error: e.code === 'ENOENT' ? 'no_cli' : 'upstream_error', message: e.message, text }); });
  child.stdin.on('error', () => {});
  child.stdin.end(SYSTEM + '\n\n' + prompt);
  child.stderr.on('data', b => { stderr = (stderr + b).slice(-4000); });
  readline.createInterface({ input: child.stdout }).on('line', line => {
    if (over) return;
    let o;
    try { o = JSON.parse(line); } catch { return; }
    if (o.type === 'item.started' && o.item?.type === 'web_search') {
      text = '';
      onStatus('正在查资料');
    } else if (o.type === 'item.completed' && o.item?.type === 'agent_message' && typeof o.item.text === 'string') {
      // CLI exposes completed messages, not guaranteed token deltas.
      // Reset previously emitted narration if another agent message follows.
      if (text) onStatus('正在整理最终回答');
      text = o.item.text;
      // Preserve the exact NDJSON text including its separators.
      if (text) onDelta(text);
    } else if (o.type === 'turn.completed') {
      completed = true;
    } else if (o.type === 'turn.failed') {
      failure = String(o.error?.message || 'Codex turn failed');
    } else if (o.type === 'error') {
      failure = String(o.message || o.error?.message || 'Codex error');
    }
  });
  child.on('close', code => {
    cleanup();
    if (over) return;
    if (code === 0 && completed && text && !failure) finish({text, model: model || 'Codex'});
    else {
      const reason = failure || stderr || 'Codex did not return a complete answer.';
      finish({ error: errorCode(reason), message: reason.trim().slice(0, 400), text });
    }
  });
  return { done, kill: () => kill() };
}
