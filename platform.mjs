import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process';

function isFile(f) { try { return fs.statSync(f).isFile(); } catch { return false; } }

// npm's Windows shim launches JavaScript. Prefer the package's native binary so cancellation
// reaches Codex directly; never pass the question or path through cmd.exe.
export function codexCommand(env = process.env) {
  const win = process.platform === 'win32';
  const override = env.VIBE_LEARNING_CODEX;
  const dirs = (env.PATH || env.Path || '').split(path.delimiter).filter(Boolean);
  if (win && env.APPDATA) dirs.push(path.join(env.APPDATA, 'npm'));
  const candidates = override ? [path.resolve(override)] : dirs.flatMap(d => win
    ? [path.join(d, 'codex.exe'), path.join(d, 'codex.cmd')]
    : [path.join(d, 'codex')]);
  for (const file of candidates) {
    if (!isFile(file)) continue;
    if (win && /\.(cmd|bat)$/i.test(file)) {
      const packageDir = path.join(path.dirname(file), 'node_modules', '@openai', 'codex');
      const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
      const triple = arch === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc';
      const vendor = path.join(packageDir, 'node_modules', '@openai', 'codex-win32-' + arch, 'vendor', triple, 'bin', 'codex.exe');
      if (isFile(vendor)) return { file: vendor, args: [] };
      const hoisted = path.join(path.dirname(file), 'node_modules', '@openai', 'codex-win32-' + arch, 'vendor', triple, 'bin', 'codex.exe');
      if (isFile(hoisted)) return {file: hoisted, args: []};
      const cli = path.join(packageDir, 'bin', 'codex.js');
      // Useful for npm versions without a directly discoverable native binary.
      if (isFile(cli)) return { file: process.execPath, args: [cli] };
      continue;
    }
    if (!/\.(cmd|bat|ps1)$/i.test(file)) return { file, args: [] };
  }
  const e = new Error('找不到可运行的 Codex CLI。请安装官方 Codex CLI，或用 VIBE_LEARNING_CODEX 指定 codex.exe 的完整路径。');
  e.code = 'ENOENT';
  throw e;
}
export function spawnCodex(args, options = {}) {
  const command = codexCommand(options.env);
  const child = spawn(command.file, [...command.args, ...args], { ...options, windowsHide: true });
  if (process.platform === 'win32' && command.args.length) {
    const kill = child.kill.bind(child);
    child.kill = sig => {
      if (child.pid && child.exitCode === null && child.signalCode === null) {
        try { execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide:true, stdio:'ignore', timeout:5000 }); return true; } catch {}
      }
      return kill(sig);
    };
  }
  return child;
}
export function codexSync(args, options = {}) {
  const command = codexCommand(options.env);
  return execFileSync(command.file, [...command.args, ...args], { windowsHide: true, ...options });
}

// Login status may be reported on stderr even on success (Codex CLI 0.177.4).
// Return only the classification; never expose process output or login material.
export function codexLoginStatus(env=process.env, run=spawnSync) {
  try {
    const command=codexCommand(env);
    const r=run(command.file,[...command.args,'login','status'],{env,encoding:'utf8',windowsHide:true,timeout:20000,stdio:['ignore','pipe','pipe']});
    if (r.error || r.status!==0) return {chatgpt:false};
    const output=String(r.stdout||'')+'\n'+String(r.stderr||'');
    return {chatgpt:output.split(/\r?\n/).some(line=>/^Logged in using ChatGPT[.!]?$/i.test(line.trim()))};
  } catch {return {chatgpt:false};}
}

// Pass only runtime/network settings and CLI discovery. Authentication is handled by
// Codex's own login; do not read, duplicate or copy tokens/configuration to this app.
export function codexEnvironment(base = process.env) {
  const allowed = new Set(['path','pathext','systemroot','windir','comspec','appdata','localappdata',
    'programfiles','programfiles(x86)','programw6432','programdata','userprofile','home','homedrive','homepath',
    'temp','tmp','tmpdir','lang','lc_all','lc_ctype','http_proxy','https_proxy','all_proxy','no_proxy',
    'ssl_cert_file','ssl_cert_dir','node_extra_ca_certs','codex_ca_certificate','codex_home','vibe_learning_codex']);
  return Object.fromEntries(Object.entries(base).filter(([k,v])=> allowed.has(k.toLowerCase()) && typeof v === 'string'));
}
export function openBrowser(url) {
  if (process.env.VIBE_LEARNING_NO_OPEN) return;
  if (process.platform === 'win32') {
    // 只接受本机学习页；用 EncodedCommand 传入，避开 cmd 的 &、% 等展开规则。
    const u = new URL(url);
    if (u.protocol !== 'http:' || u.hostname !== '127.0.0.1') throw new Error('只打开本机学习页');
    const command = 'Start-Process -FilePath ' + "'" + url.replaceAll("'", "''") + "'";
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', Buffer.from(command, 'utf16le').toString('base64')], { windowsHide: true }, e => { if (e) console.error('请手动打开：' + url); });
  } else {
    execFile(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], e => { if (e) console.error('请手动打开：' + url); });
  }
}

export function findBrowser() {
  return [process.env.CHROME,
    ...[process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean).flatMap(d => [path.join(d, 'Google', 'Chrome', 'Application', 'chrome.exe'), path.join(d, 'Microsoft', 'Edge', 'Application', 'msedge.exe')]),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium', '/usr/bin/google-chrome', '/usr/bin/chromium',
  ].filter(Boolean).find(f => fs.existsSync(f));
}
