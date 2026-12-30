import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {execFileSync,spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {findBrowser} from '../platform.mjs';

const here=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function freePort(){
 const s=net.createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const p=s.address().port;await new Promise(r=>s.close(r));return p;
}
function write(p,v){fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,JSON.stringify(v));}
function call(base,route,body,origin=base){
 return fetch(base+route,body===undefined?{headers:{Connection:'close'}}:{method:'POST',headers:{'Content-Type':'application/json',Origin:origin,Connection:'close'},body:JSON.stringify(body)});
}
async function get(base,route){const r=await call(base,route);assert.equal(r.status,200);return r.json();}
async function command(env,...a){return execFileSync(process.execPath,a,{cwd:here,env,encoding:'utf8',windowsHide:true,timeout:20000});}
async function browserSession(exe,prof){
const p=spawn(exe,['--headless=new','--no-first-run','--no-default-browser-check','--remote-debugging-port=0','--user-data-dir='+prof,'--window-size=1330,950','about:blank'],{windowsHide:true,stdio:'ignore'});
let ws=null,seq=0;const pend=new Map();
try {
 for(let i=0;i<150;i++){
  try{const port=fs.readFileSync(path.join(prof,'DevToolsActivePort'),'utf8').split('\n')[0];const tabs=await (await fetch('http://127.0.0.1:'+port+'/json')).json();const page=tabs.find(t=>t.type==='page');if(page){ws=new WebSocket(page.webSocketDebuggerUrl);break;}}catch{}
  await wait(100);
 }
 if(!ws)throw new Error('headless browser did not start');
 await new Promise((r,j)=>{ws.addEventListener('open',r,{once:true});ws.addEventListener('error',j,{once:true});});
 ws.addEventListener('message',e=>{const v=JSON.parse(e.data);if(pend.has(v.id)){const q=pend.get(v.id);pend.delete(v.id);clearTimeout(q.timer);v.error?q.reject(new Error(v.error.message)):q.resolve(v.result);}});
 const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;const timer=setTimeout(()=>{pend.delete(id);reject(new Error('CDP timeout'));},5000);pend.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}));});
 const ev=async expression=>{const v=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(v.exceptionDetails)throw new Error('browser script error: '+v.exceptionDetails.text);return v.result?.value;};
 await send('Runtime.enable');await send('Page.enable');
 const until=async(expr)=>{for(let i=0;i<100;i++){try{if(await ev(expr))return;}catch{}await wait(100);}throw new Error('UI wait timed out: '+expr);};
 const navigate=async url=>{await send('Page.navigate',{url});await until('document.readyState==="complete" && location.href==='+JSON.stringify(url));await ev('window.confirm=()=>true');};
 const shot=async f=>{const r=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(f,Buffer.from(r.data,'base64'));};
 const close=async()=>{if(ws?.readyState===WebSocket.OPEN)ws.send(JSON.stringify({id:2147483646,method:'Browser.close'}));if(p.exitCode===null){await Promise.race([new Promise(r=>p.once('exit',r)),wait(4000)]);if(p.exitCode===null)p.kill();}ws?.close();};
 return{ev,until,navigate,shot,close};
}catch(e){try{p.kill()}catch{};ws?.close();throw e;}
}

test('two localhost services: real user entry, project toggle, selected attachment, export, browser receive and verified receipt', {timeout:120000},async t=>{
 const exe=findBrowser();
 if(!exe||typeof WebSocket==='undefined'){t.skip('headless browser requires Chrome/Edge and Node WebSocket');return;}
 const root=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'vibe-sync-ui-'));
 const a=path.join(root,'a'),b=path.join(root,'b'),handoff=path.join(root,'transport'),prof=path.join(root,'browser');
 for(const d of [a,b,handoff,prof])fs.mkdirSync(d);
 const project=path.join(a,'personal-study');write(path.join(project,'topic.json'),{schema:2,slug:'personal-study',title:'学习栈',scope:'数据结构',brief:'LIFO',learner:'LOCAL_PRIVATE_PROFILE',sources:[],starters:[],createdAt:'2026-01-01T00:00:00.000Z'});
 write(path.join(project,'data','qa','q1.json'),{id:'q1',at:'2026-01-01T00:00:00.000Z',q:'栈是什么？',blocks:[{t:'text',md:'后进先出。'}]});
 fs.mkdirSync(path.join(project,'files'));fs.writeFileSync(path.join(project,'files','selected.md'),'同步资料');fs.writeFileSync(path.join(project,'files','local.md'),'不应发送');
 const ports=[await freePort(),await freePort()];assert.notEqual(ports[0],ports[1]);
 const envs=[a,b].map((d,i)=>({...process.env,VIBE_LEARNING_HOME:d,VIBE_LEARNING_PORT:String(ports[i]),VIBE_LEARNING_NO_OPEN:'1',VIBE_LEARNING_BACKEND:'cli'}));
 const bases=ports.map(p=>'http://127.0.0.1:'+p);
 let browser;
 try{
  for(const e of envs)await command(e,'serve.mjs');
  const [A,B]=bases;
  assert.equal((await call(A,'/api/sync/project',{slug:'personal-study',enabled:true,confirm:true},'https://example.invalid')).status,403);
  assert.equal((await call(A,'/api/sync/export',{slug:'personal-study',confirm:true})).status,409);
  assert.match(await (await call(A,'/')).text(),/双机同步设置/);
  browser=await browserSession(exe,prof);
  const {ev,until,navigate,shot}=browser;
  const click=async text=>ev(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent===${JSON.stringify(text)});if(!b||b.disabled)return false;b.click();return true;})()`);
  const configure=async base=>{
    await navigate(base+'/_sync');await until('document.getElementById("transport")!==null');
    await ev(`(()=>{document.getElementById("transport").value=${JSON.stringify(handoff)};document.getElementById("transport-confirm").checked=true;document.getElementById("configure").click();return true;})()`);
    await until('document.getElementById("message").textContent.includes("专用传输目录已保存")');
    await until('document.getElementById("directory-status").textContent.includes("已配置")');
  };
  await configure(A);
  await until('document.querySelector("[data-slug=personal-study]")!==null');
  assert.equal(await click('开启此主题同步'),true);
  await until('document.querySelector("[data-slug=personal-study]").textContent.includes("同步已开启") && document.querySelector("[data-slug=personal-study] .files input")');
  await ev(`(()=>{const label=[...document.querySelectorAll('[data-slug=personal-study] .files label')].find(x=>x.textContent.includes("selected.md"));label.querySelector('input').click();return true;})()`);
  assert.equal(await click('保存附件选择'),true);await until('document.getElementById("message").textContent.includes("附件白名单已保存")');
  await until('[...document.querySelectorAll("button")].some(x=>x.textContent==="生成同步包"&&!x.disabled)');
  assert.equal(await click('生成同步包'),true);await until('document.getElementById("message").textContent.includes("本地同步包已生成")');
  const stA=await get(A,'/api/sync/status');
  assert.equal(stA.topics.find(x=>x.slug==='personal-study').enabled,true);assert.equal(stA.receipts.length,0);
  await shot(path.join(root,'sender.png'));
  await configure(B);await until('document.querySelector("[data-package]")!==null');
  const stB=await get(B,'/api/sync/status');assert.equal(stB.inbox.length,1);assert.equal(stB.inbox[0].attachments.length,1);
  await ev(`(()=>{document.querySelector('[data-package] .files input').click();return true;})()`);
  assert.equal(await click('接收并加入同步'),true);
  await until('document.getElementById("message").textContent.includes("接收已验证")');
  const after=await get(B,'/api/sync/status');assert.equal(after.inbox.length,0);assert.equal(after.imports[0].status,'applied');
  const slug=after.imports[0].slug;assert.equal((await get(B,'/api/home')).topics[0].slug,slug);
  assert.equal((await call(B,'/'+slug+'/')).status,200);
  await shot(path.join(root,'receiver.png'));
  const doc=await get(B,'/'+slug+'/api/doc?path=qa/q1');assert.equal(doc.data.blocks[0].md,'后进先出。');
  assert.equal(fs.readFileSync(path.join(b,slug,'files','selected.md'),'utf8'),'同步资料');assert.equal(fs.existsSync(path.join(b,slug,'files','local.md')),false);
  assert.equal((await get(A,'/api/sync/status')).receipts[0].result,'applied');
  assert.equal((await get(A,'/api/sync/status')).connection,'unverified');
  // Exercise actual server timer, not direct invocation of autoTick.
  await until('!document.body.hasAttribute("aria-busy")');
  assert.equal(await click('启用后台自动同步'),true);
  await until('document.getElementById("message").textContent.includes("自动同步已启用") && !document.body.hasAttribute("aria-busy")');
  await navigate(A+'/_sync');
  await until('document.querySelector("[data-slug=personal-study] .panel input[type=text]")');
  assert.equal(await click('启用后台自动同步'),true);
  await until('document.getElementById("message").textContent.includes("自动同步已启用") && !document.body.hasAttribute("aria-busy")');
  const post={id:'a2',q:'automatic test',blocks:[{t:'text',md:'auto from A'}],at:'2026-01-02T00:00:00.000Z'};
  write(path.join(a,'personal-study','data','qa','a2.json'),post);
  write(path.join(b,slug,'data','qa','b2.json'),{...post,id:'b2',blocks:[{t:'text',md:'auto from B'}]});
  const deadline=Date.now()+75000;
  while(Date.now()<deadline&&(!fs.existsSync(path.join(b,slug,'data','qa','a2.json'))||!fs.existsSync(path.join(a,'personal-study','data','qa','b2.json'))))await wait(1000);
  assert.equal((await get(B,'/'+slug+'/api/doc?path=qa/a2')).data.blocks[0].md,'auto from A');
  assert.equal((await get(A,'/personal-study/api/doc?path=qa/b2')).data.blocks[0].md,'auto from B');
  await navigate(B+'/_sync');await until('document.querySelector("[data-slug] .panel input[type=text]")');
  await shot(path.join(root,'automatic.png'));
  console.log('synthetic browser evidence:',root);
 }finally{if(browser)await browser.close();for(const e of envs){try{await command(e,'serve.mjs','stop');}catch{}}}
});
