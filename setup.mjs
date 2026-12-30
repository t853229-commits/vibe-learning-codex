#!/usr/bin/env node
// Generate the Windows Codex launcher and shortcuts without changing script policy.
import { setupWindows } from './windows/setup.mjs';
if (process.platform === 'win32') setupWindows();
else console.log('非 Windows 平台暂未验证快捷方式；请直接运行 node serve.mjs。');
