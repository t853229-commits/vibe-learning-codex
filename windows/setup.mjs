import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { codexSync, codexEnvironment } from '../platform.mjs';
import { appServerEnvironment } from '../app-server-home.mjs';

const here = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export function setupWindows() {
  const backend=process.env.VIBE_LEARNING_BACKEND||'cli';
  if (!['cli','app-server'].includes(backend)) throw new Error('VIBE_LEARNING_BACKEND must be cli or app-server');
  const cliEnv=backend==='app-server'?appServerEnvironment():codexEnvironment(process.env);
  codexSync(['--version'], { env: cliEnv, stdio: 'pipe', timeout: 20000 });
  try {
    const status = codexSync(['login', 'status'], { env: cliEnv, encoding: 'utf8', timeout: 20000 });
    if (!/Logged in using ChatGPT/i.test(status)) console.warn('登录状态不是 ChatGPT；请确认当前 Codex 计费配置。');
  } catch { console.warn('未确认登录状态；提问前请确认 Codex CLI 可用。'); }
  const data = process.env.VIBE_LEARNING_HOME || path.join(here, 'data-codex');
  const appDir = process.env.VIBE_LEARNING_APP_DIR || here;
  fs.mkdirSync(data, { recursive: true });
  fs.mkdirSync(appDir, { recursive: true });
  const launcher = path.join(appDir, 'Start Vibe Learning Codex.mjs');
  const config = { VIBE_LEARNING_HOME: data };
  for (const key of ['VIBE_LEARNING_PORT','VIBE_LEARNING_CODEX','VIBE_LEARNING_MODEL','VIBE_LEARNING_EFFORT','VIBE_LEARNING_WEB_SEARCH','VIBE_LEARNING_BACKEND']) {
    if (process.env[key]) config[key] = process.env[key];
  }
  // A JavaScript entry point avoids changing PowerShell execution policy.
  // Only non-secret app settings are saved, not credentials, login state or proxies.
  fs.writeFileSync(launcher, [
    "import { spawn } from 'node:child_process';",
    "const config = " + JSON.stringify(config) + ";",
    "const child = spawn(process.execPath, [" + JSON.stringify(path.join(here, 'serve.mjs')) + "], { cwd:" + JSON.stringify(here) + ", env:{...process.env,...config}, windowsHide:true, stdio:'inherit' });",
    "child.on('error', e => { console.error(e.message); process.exitCode = 1; });",
    "child.on('close', code => { process.exitCode = code || 0; });",
  ].join('\n') + '\n','utf8');
  const ps = s => "'" + s.replaceAll("'", "''") + "'";
  const shortcutDirs = [appDir, ...(process.env.VIBE_LEARNING_DESKTOP ? [process.env.VIBE_LEARNING_DESKTOP] : [])];
  for (const dir of shortcutDirs) {
    fs.mkdirSync(dir, { recursive: true });
    const link = path.join(dir, 'Vibe Learning Codex.lnk');
    const script = `$ProgressPreference = 'SilentlyContinue'; $w = New-Object -ComObject WScript.Shell; $s = $w.CreateShortcut(${ps(link)}); if ((Test-Path -LiteralPath ${ps(link)}) -and $s.WorkingDirectory -ne ${ps(here)}) { Write-Output '保留其他项目的同名快捷方式'; exit 0 }; $s.TargetPath = ${ps(process.execPath)}; $s.Arguments = ${ps('"' + launcher + '"')}; $s.WorkingDirectory = ${ps(here)}; $s.IconLocation = ${ps(process.execPath + ',0')}; $s.WindowStyle = 7; $s.Save()`;
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { windowsHide: true });
  }
  if (!process.env.VIBE_LEARNING_NO_OPEN) execFileSync(process.execPath, [launcher], { windowsHide: true, stdio: 'inherit' });
  console.log(`Vibe Learning Codex 启动入口已生成：${launcher}\n双击项目里的 Vibe Learning Codex 快捷方式即可打开。\n学习记录：${data}\n使用本机 Codex CLI 登录及计费配置；默认 medium 推理强度。`);
}
