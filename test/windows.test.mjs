
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { codexCommand, findBrowser, codexEnvironment, codexLoginStatus } from '../platform.mjs';
import { codexArgs } from '../codex-agent.mjs';

const request = (url, options = {}) => fetch(url, { ...options, headers: { Connection:'close', ...options.headers } });
const here = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

test('Codex arguments are least-privilege and login config is not copied', () => {
  const flags = codexArgs({tools:'learn', model:'test-model', effort:'high',webSearch:'cached'});
  for (const flag of ['--ephemeral','--ignore-user-config','--skip-git-repo-check','--json']) assert.ok(flags.includes(flag));
  for (const feature of ['shell_tool','unified_exec','apps','plugins']) assert.ok(flags.includes(feature));
  assert.equal(flags[flags.indexOf('--sandbox')+1],'read-only');
  assert.ok(flags.includes('approval_policy="never"'));
  assert.ok(flags.includes('web_search="cached"'));
  assert.ok(codexArgs({tools:'none',webSearch:'cached'}).includes('web_search="disabled"'));
  assert.ok(flags.includes('model_reasoning_effort="high"'));
  assert.throws(()=>codexArgs({effort:'invalid'}), /EFFORT/);
  assert.throws(()=>codexArgs({webSearch:'live'}), /WEB_SEARCH/);
  assert.ok(!flags.includes('--trust') && !flags.includes('danger-full-access'));
  const env=codexEnvironment({PATH:'test',CODEX_HOME:'normal-login-dir',HTTP_PROXY:'http://local-proxy',OPENAI_API_KEY:'not-forwarded',CODEX_ACCESS_TOKEN:'not-forwarded',UNRELATED_SECRET:'not-forwarded'});
  assert.deepEqual(env,{PATH:'test',CODEX_HOME:'normal-login-dir',HTTP_PROXY:'http://local-proxy'});
});

test('Windows: 安装、中文空格路径、后台启停、Codex 问答和持久化', { skip: process.platform !== 'win32', timeout: 90000 }, async () => {
  const work = path.join(here, 'work');
  fs.mkdirSync(work, { recursive: true });
  const temp = fs.mkdtempSync(path.join(work, 'Windows 中文 path-'));
  const data = path.join(temp, 'data');
  const mock = path.join(temp, 'cli with spaces');
  const cli = path.join(mock, 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
  const pidFile = path.join(path.dirname(cli), 'running-pid');
  fs.mkdirSync(path.dirname(cli), { recursive: true });
  const shim = path.join(mock, 'codex.cmd');
  fs.writeFileSync(shim, '@echo off\r\n');
  fs.writeFileSync(cli, `
    const fs = require('node:fs'); const path = require('node:path');
    const args = process.argv.slice(2);
    if (args.includes('--version')) { console.log('mock codex'); process.exit(); }
    if (args.includes('login')) { console.log('Logged in using ChatGPT'); process.exit(); }
    let p=''; process.stdin.setEncoding('utf8'); process.stdin.on('data', s=>p+=s);
    process.stdin.on('end', ()=>{
      if (args[0] !== 'exec' || !args.includes('--ignore-user-config') || !args.includes('--ephemeral') || args[args.indexOf('--sandbox')+1]!=='read-only') process.exit(2);
      if (!['shell_tool','unified_exec','apps','plugins'].every(x=>args.includes(x))) process.exit(2);
      if (process.env.UNRELATED_SECRET) process.exit(2);
      if (p.endsWith('wait')) { fs.writeFileSync(path.join(__dirname,'running-pid'),String(process.pid)); setTimeout(()=>{},60000); return; }
      if (p.endsWith('fail')) {console.log(JSON.stringify({type:'turn.failed',error:{message:'429 rate limit'}}));process.exit(1);}
      const answer = p.endsWith('Windows smoke') ? [JSON.stringify({t:'text',md:'中文流式回答 & %'}),JSON.stringify({t:'view',kind:'draw',title:'模型',alt:'图',svg:'<svg viewBox="0 0 1 1"></svg>'})].join('\\n') : JSON.stringify({title:'Windows 测试', scope:'测试', brief:'本地替身', starters:['为什么？']});
      console.log(JSON.stringify({type:'thread.started',thread_id:'mock'}));
      console.log(JSON.stringify({type:'item.completed',item:{id:'msg',type:'agent_message',text:answer}}));
      console.log(JSON.stringify({type:'turn.completed',usage:{input_tokens:1,output_tokens:1}}));
    });
  `);
  assert.equal(codexCommand({ VIBE_LEARNING_CODEX: shim }).file, process.execPath);
  assert.deepEqual(codexCommand({ VIBE_LEARNING_CODEX: shim }).args, [cli]);
  assert.throws(() => codexCommand({ VIBE_LEARNING_CODEX: path.join(temp, 'missing.exe') }), /找不到/);
  const loginEnv={VIBE_LEARNING_CODEX:shim};
  const fake=(status,stdout,stderr)=>()=>({status,stdout,stderr});
  assert.equal(codexLoginStatus(loginEnv,fake(0,'','Logged in using ChatGPT')).chatgpt,true);
  assert.equal(codexLoginStatus(loginEnv,fake(0,'Logged in using ChatGPT','')).chatgpt,true);
  assert.equal(codexLoginStatus(loginEnv,fake(1,'','Logged in using ChatGPT')).chatgpt,false);
  assert.equal(codexLoginStatus(loginEnv,fake(0,'','Logged in using API key')).chatgpt,false);
  assert.equal(codexLoginStatus(loginEnv,fake(0,'','Not logged in using ChatGPT')).chatgpt,false);
  const probe = net.createServer();
  await new Promise(r => probe.listen(0, '127.0.0.1', r));
  const port = probe.address().port;
  await new Promise(r => probe.close(r));
  const env = { ...process.env, VIBE_LEARNING_BACKEND: 'cli', VIBE_LEARNING_HOME: data, VIBE_LEARNING_PORT: String(port), VIBE_LEARNING_NO_OPEN: '1', VIBE_LEARNING_CODEX: shim, VIBE_LEARNING_MODEL: 'test-model', VIBE_LEARNING_EFFORT:'low', VIBE_LEARNING_APP_DIR: path.join(temp, 'launcher'), VIBE_LEARNING_DESKTOP: '', UNRELATED_SECRET:'must-not-leak' };
  const command = (...args) => execFileSync(process.execPath, args, { cwd: here, env, windowsHide: true, encoding: 'utf8', timeout: 25000 });
  const base = 'http://127.0.0.1:' + port;
  const headers = { Origin: base, 'Content-Type': 'application/json' };
  try {
    command('setup.mjs');
    const launcher = path.join(env.VIBE_LEARNING_APP_DIR, 'Start Vibe Learning Codex.mjs');
    assert.match(fs.readFileSync(launcher,'utf8'), /VIBE_LEARNING_MODEL/);
    assert.ok(fs.existsSync(path.join(env.VIBE_LEARNING_APP_DIR, 'Vibe Learning Codex.lnk')));
    command(launcher);
    let ready = false;
    for (let i=0;i<100;i++) {
      try { ready = (await request(base + '/__vl')).ok; if (ready) break; } catch {}
      await new Promise(r=>setTimeout(r,100));
    }
    assert.ok(ready, '启动入口启动服务');
    const first = await (await request(base + '/__vl')).json();
    assert.equal(first.app, 'vibe-learning-codex');
    command('serve.mjs');
    assert.equal((await (await request(base + '/__vl')).json()).pid, first.pid, '重复启动复用服务');
    // A service using another data root must not be replaced or stopped.
    const otherEnv={...env,VIBE_LEARNING_HOME:path.join(temp,'other-data')};
    assert.throws(()=>execFileSync(process.execPath,['serve.mjs'],{cwd:here,env:otherEnv,windowsHide:true,stdio:'pipe',timeout:10000}));
    execFileSync(process.execPath,['serve.mjs','stop'],{cwd:here,env:otherEnv,windowsHide:true,stdio:'pipe',timeout:10000});
    assert.equal((await (await request(base + '/__vl')).json()).pid,first.pid);
    assert.match(await (await request(base)).text(), /Vibe Learning/);
    assert.equal((await request(base + '/_vendor/marked.min.js')).status, 200);
    assert.equal((await request(base + '/api/new', {method:'POST', headers:{...headers, Origin:'https://invalid.example'}, body:'{}'})).status, 403);
    const created = await request(base + '/api/new', { method: 'POST', headers, body: JSON.stringify({q:'中文问题'}) });
    assert.equal(created.status, 200);
    const {slug} = await created.json();
    assert.equal((await request(base + '/' + slug + '/')).status, 200);
    const ask = prompt => request(base + '/' + slug + '/api/ask', { method:'POST', headers, body:JSON.stringify({tools:false, turns:[{role:'user',content:prompt}]}) });
    const chunks = (await (await ask('Windows smoke')).text()).trim().split('\n').map(s=>JSON.parse(s));
    assert.equal(JSON.parse(chunks[0].delta.split('\n')[0]).md, '中文流式回答 & %');
    assert.equal(JSON.parse(chunks[0].delta.split('\n')[1]).kind, 'draw');
    assert.equal(chunks.at(-1).done, true);
    assert.equal(chunks.at(-1).model,'test-model');
    assert.equal(chunks.at(-1).text,chunks[0].delta);
    const error = (await (await ask('fail')).text()).trim().split('\n').map(s=>JSON.parse(s)).at(-1);
    assert.equal(error.error,'rate_limited');
    const payload = { q:'中文', at:new Date().toISOString(), blocks:[{t:'text',md:'持久化'}] };
    const saved = await (await request(base + '/' + slug + '/api/add?col=qa', {method:'POST',headers,body:JSON.stringify(payload)})).json();
    assert.equal(JSON.parse(fs.readFileSync(path.join(data,slug,'data','qa',saved.id+'.json'),'utf8')).q,'中文');
    command('serve.mjs', 'stop');
    command('serve.mjs');
    assert.equal((await (await request(base + '/api/home')).json()).topics.length, 1);
    // A source change should trigger one service restart, as in upstream.
    const platform = path.join(here, 'platform.mjs');
    const before = fs.statSync(platform);
    try {
      fs.utimesSync(platform, before.atime, new Date(Date.now() + 1000));
      const pid = (await (await request(base + '/__vl')).json()).pid;
      command('serve.mjs');
      assert.notEqual((await (await request(base + '/__vl')).json()).pid, pid);
    } finally { fs.utimesSync(platform, before.atime, before.mtime); }
    const pending = ask('wait').then(r=>r.text()).catch(()=>null);
    for (let i=0;i<100 && !fs.existsSync(pidFile);i++) await new Promise(r=>setTimeout(r,50));
    assert.ok(fs.existsSync(pidFile));
    const agentPid = Number(fs.readFileSync(pidFile,'utf8'));
    command('serve.mjs', 'stop');
    await pending;
    assert.throws(()=>process.kill(agentPid,0), '停止服务时取消正在进行的 AI 请求');
  } finally {
    try { command('serve.mjs', 'stop'); } catch {}
    assert.ok(path.resolve(temp).startsWith(path.resolve(work) + path.sep));
    // Retain the synthetic fixture for visual checks; never delete learner data.
  }
});
