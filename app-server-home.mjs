import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {codexEnvironment} from './platform.mjs';

export const disabledFeatures = Object.freeze([
  'shell_tool','unified_exec','apps','plugins','hooks','multi_agent_v2',
  'code_mode','code_mode_host','image_generation','view_image','request_permissions_tool',
  'skill_mcp_dependency_install','remote_plugin','tool_suggest','memories',
  'in_app_browser','in_app_local_automation',
]);
export const homeConfig = [
  'model_provider = "openai"',
  'forced_login_method = "chatgpt"',
  'cli_auth_credentials_store = "keyring"',
  'approval_policy = "never"',
  'sandbox_mode = "read-only"',
  'project_doc_max_bytes = 0',
  'web_search = "disabled"',
  'mcp_servers = {}',
  '[agents]',
  'enabled = false',
  '[features]',
  ...disabledFeatures.map(f => f + ' = false'),
  'skip_host_skill_discovery = true',
  '',
].join('\n');

const MARKER = 'vibe-learning-app-server-home-v1\n';
export function appServerHome(homeDir = os.homedir()) {
  return path.join(path.resolve(homeDir), '.vibe-learning-codex-app-server');
}
function fail(message) {
  const e = new Error(message);
  e.code = 'isolation_failed';
  throw e;
}
function isPlainFile(p) {
  try { const s=fs.lstatSync(p); return s.isFile() && !s.isSymbolicLink(); } catch { return false; }
}
function samePath(a,b) {
  const x=path.resolve(a), y=path.resolve(b);
  return process.platform==='win32' ? x.toLowerCase()===y.toLowerCase() : x===y;
}
export function verifyAppServerHome(home = appServerHome()) {
  const p = path.resolve(home);
  let st;
  try { st=fs.lstatSync(p); } catch { fail('未初始化独立 App Server 登录目录：请先运行 node app-server-setup.mjs --prepare 或 --login。'); }
  if (!st.isDirectory() || st.isSymbolicLink() || !samePath(fs.realpathSync(p),p)) fail('独立 App Server 登录目录不是普通目录，不会启动。');
  const marker=path.join(p,'.vibe-learning-managed');
  const cfg=path.join(p,'config.toml');
  if (!isPlainFile(marker) || fs.readFileSync(marker,'utf8')!==MARKER ||
      !isPlainFile(cfg) || fs.readFileSync(cfg,'utf8')!==homeConfig) fail('独立 App Server 配置已变化，拒绝启动；请备份并使用干净的新目录，不会覆盖旧配置。');
  // Codex manages built-in skills in skills/.system. No personal/extra skills, hooks or
  // instructions should be discovered from this app-owned home. Never inspect auth data.
  for (const name of ['AGENTS.md','AGENTS.override.md','hooks','hooks.json','rules','plugins','profiles']) {
    if (fs.existsSync(path.join(p,name))) fail('独立 App Server 目录中出现额外指令或扩展：'+name+'。拒绝启动。');
  }
  const skills=path.join(p,'skills');
  if (fs.existsSync(skills)) {
    if (fs.lstatSync(skills).isSymbolicLink() ||
        fs.readdirSync(skills).some(name=>name!=='.system')) fail('独立 App Server 目录含非系统技能，拒绝启动。');
  }
  return p;
}
export function prepareAppServerHome(home = appServerHome()) {
  const p=path.resolve(home);
  if (fs.existsSync(p)) return verifyAppServerHome(p);
  fs.mkdirSync(p,{mode:0o700});
  // Exclusive writes: never overwrite a user's existing configuration.
  fs.writeFileSync(path.join(p,'config.toml'),homeConfig,{encoding:'utf8',flag:'wx',mode:0o600});
  fs.writeFileSync(path.join(p,'.vibe-learning-managed'),MARKER,{encoding:'utf8',flag:'wx',mode:0o600});
  return verifyAppServerHome(p);
}
export function appServerEnvironment(base = process.env, home = appServerHome()) {
  return {...codexEnvironment(base), CODEX_HOME:verifyAppServerHome(home)};
}
