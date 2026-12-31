import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {execFileSync,spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {findBrowser} from '../platform.mjs';
import {windowsVoices} from '../voice-native.mjs';
import {kokoroVoices} from '../voice-kokoro.mjs';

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
 const resize=(width,height)=>send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});return{ev,until,navigate,shot,close,resize};
}catch(e){try{p.kill()}catch{};ws?.close();throw e;}
}

test('actual isolated home/topic pages, simulated on-device speech events, local voice selection', {timeout:90000},async t=>{
 const exe=findBrowser(); if(!exe||typeof WebSocket==='undefined'){t.skip('headless browser requires Chrome/Edge and Node WebSocket');return;}
 const root=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'vibe-voice-ui-'));
 const data=path.join(root,'data');fs.mkdirSync(data); const prof=path.join(root,'profile');
 const project=path.join(data,'personal-study');write(path.join(project,'topic.json'),{schema:2,slug:'personal-study',title:'学习栈',scope:'数据结构',brief:'LIFO',learner:'',sources:[],starters:[],createdAt:'2026-01-01T00:00:00.000Z'});
 write(path.join(project,'data','qa','q1.json'),{id:'q1',at:'2026-01-01T00:00:00.000Z',q:'栈是什么？',blocks:[{t:'text',md:'后进先出。'}]});
 const port=await freePort(),base='http://127.0.0.1:'+port,env={...process.env,VIBE_LEARNING_HOME:data,VIBE_LEARNING_PORT:String(port),VIBE_LEARNING_NO_OPEN:'1',VIBE_LEARNING_BACKEND:'cli'};
 let ui;
 try{
  await command(env,'serve.mjs');ui=await browserSession(exe,prof);await ui.navigate(base+'/');await ui.until('document.querySelector("[data-vibe-voice]")?.dataset.mounted==="true"');
  assert.equal(await ui.ev('document.querySelector("[data-vibe-voice]").parentElement.classList.contains("ask-row")'),true);
  assert.equal(await ui.ev('document.querySelector(".vl-voice-popover").hidden'),true);
  assert.equal(await ui.ev('!!document.querySelector("[data-vl-action=mic]") && !!document.querySelector("[data-vl-action=settings]")'),true);
  await ui.shot(path.join(root,'voice-home-new.png'));
  const actual=await ui.ev(`(async()=>{const C=window.SpeechRecognition||window.webkitSpeechRecognition;let caps={api:typeof C?.available==='function',install:typeof C?.install==='function',localVoices:(speechSynthesis?.getVoices()||[]).filter(v=>v.localService).map(v=>v.lang)};for(const lang of ['zh-CN','en-US']){try{caps[lang]=await C.available({langs:[lang],processLocally:true})}catch{caps[lang]='unavailable'}}return caps})()`);
  console.log('Actual isolated Chrome/Edge capability probe:',JSON.stringify(actual));
  assert.match(await (await fetch(base+'/_voice.mjs')).text(),/processLocally/);
  const native=await get(base,'/api/voice/voices');assert.ok(Array.isArray(native.voices));assert.ok(native.voices.every(v=>v.localService===true&&v.native===true));
  const osVoices=await windowsVoices().catch(()=>[]);assert.deepEqual(native.voices.filter(v=>v.engine!=='kokoro').map(v=>v.name).sort(),osVoices.map(v=>v.name).sort());console.log('Native voices from actual HTTP endpoint:',native.voices.map(v=>v.lang).join(',')); const english=native.voices.find(v=>v.lang.startsWith('en')&&v.engine!=='kokoro');
  if(english){
    const payload={text:'A stack is last in first out.',voice:english.name,rate:1};
    assert.equal((await call(base,'/api/voice/speak',payload,'https://example.invalid')).status,403);
    const sound=await call(base,'/api/voice/speak',payload);assert.equal(sound.status,200);assert.equal(sound.headers.get('content-type'),'audio/wav');assert.equal(Buffer.from(await sound.arrayBuffer()).toString('ascii',0,4),'RIFF');
    await ui.ev(`(()=>{const lang=document.querySelector('[data-vibe-voice] select');lang.value='en-US';lang.dispatchEvent(new Event('change'));document.querySelector('[data-vl-action=settings]').click()})()`);
    await ui.until('Array.from(document.querySelectorAll("[data-vibe-voice] select:nth-of-type(1) option")).some(x=>x.textContent.includes("Windows"))');
  }
  const neural=kokoroVoices();assert.equal(native.voices.filter(v=>v.engine==='kokoro').length,neural.length);
  if(neural.length){
    await ui.until('Array.from(document.querySelectorAll("[data-vibe-voice] select option")).some(x=>x.textContent.includes("本地神经音色"))');
    await ui.ev(`(()=>{const s=document.querySelector('[data-vibe-voice] select');s.value='en-US';s.dispatchEvent(new Event('change'));})()`);
    await ui.until('Array.from(document.querySelectorAll("[data-vibe-voice] select option:checked")).some(x=>x.textContent.includes("Kokoro"))');
    const v=neural.find(x=>x.lang==='en-US'),payload={voice:v.name,text:'Learning is useful.',rate:1};
    assert.equal((await call(base,'/api/voice/speak',payload,'https://example.invalid')).status,403);
    const wave=await call(base,'/api/voice/speak',payload);assert.equal(wave.status,200);const b=Buffer.from(await wave.arrayBuffer());assert.equal(b.toString('ascii',0,4),'RIFF');assert.ok(b.length>1000);
    console.log('Kokoro verified through actual localhost voice API and default voice picker');
  }
  // Inject only synthetic adapter in this isolated browser; test UI entry and draft behavior, no real microphone or cloud.
  const fake=`class Fake {constructor(){this.processLocally=false}static async available(o){if(!o.processLocally)throw Error('cloud');return 'available'}static async install(){return true}start(){if(!this.processLocally)throw Error('cloud');window.__rec=this;this.onresult({resultIndex:0,results:[Object.assign([{transcript:this.lang==='zh-CN'?'解释 Java 栈':'Explain a stack'}],{isFinal:true})]})}stop(){this.onend()}abort(){this.onend()}};window.SpeechRecognition=Fake;const root=document.createElement('div');root.dataset.input='#q';document.body.append(root);root.id='fakeVoice';(await import('/_voice.mjs')).mountVoice(root,window)`;
  await ui.ev('(async()=>{'+fake+'})()');await ui.ev(`(()=>{let e=document.querySelector('#fakeVoice select');e.value='zh-CN';e.dispatchEvent(new Event('change'));})()`);await ui.until('document.querySelector("#fakeVoice [data-vl-action=mic]").getAttribute("aria-label")==="语音输入"');
  await ui.ev('document.querySelector("#fakeVoice [data-vl-action=mic]").click()');await ui.until('document.getElementById("q").value.includes("解释 Java 栈")');
  await ui.ev('document.querySelector("#fakeVoice [data-vl-action=mic]").click()');
  assert.equal(await ui.ev('document.getElementById("q").value'),'解释 Java 栈');
  assert.equal((await get(base,'/api/home')).topics.length,1);
  await ui.ev(`(()=>{let e=document.querySelector('#fakeVoice select');e.value='en-US';e.dispatchEvent(new Event('change'));})()`);await ui.until('document.querySelector("#fakeVoice [data-vl-action=mic]").getAttribute("aria-label")==="语音输入"');
  await ui.ev('document.querySelector("#fakeVoice [data-vl-action=mic]").click()');await ui.until('document.getElementById("q").value.includes("Explain a stack")');await ui.ev('document.querySelector("#fakeVoice [data-vl-action=mic]").click()');
  const page=await fetch(base+'/_voice-file');assert.match(page.headers.get('permissions-policy'),/microphone=\(\)/);
  await ui.ev(`(()=>{const root=document.querySelector('[data-vibe-voice]');document.querySelector('[data-vl-action=settings]').click();Array.from(root.querySelectorAll('button')).find(x=>x.textContent.includes('转写音频文件')).click()})()`);
  await ui.until('document.querySelector("iframe[title=本地音频转写]")?.contentDocument?.querySelector("#file:not(:disabled)")');
  assert.equal(await ui.ev('document.querySelector("iframe[title=本地音频转写]").contentDocument.featurePolicy.allowsFeature("microphone")'),false);
  await ui.ev('window.postMessage({kind:"vibe-voice-draft",text:"UNTRUSTED"},location.origin)');
  await ui.ev(`(()=>{const d=document.querySelector("iframe[title=本地音频转写]").contentDocument;const x=d.querySelector("#draft");x.value="本机音频转写草稿";x.dispatchEvent(new d.defaultView.Event('input'));d.querySelector("#apply").click()})()`);
  await ui.until('document.getElementById("q").value.includes("本机音频转写草稿")');
  assert.equal(await ui.ev('document.getElementById("q").value.includes("UNTRUSTED")'),false);
  await ui.navigate(base+'/personal-study/');await ui.until('document.querySelector("[data-vibe-voice]")?.dataset.mounted==="true"');assert.equal(await ui.ev('document.querySelector("[data-vibe-voice]").dataset.input'),'#ask-input');
  assert.ok((await ui.ev('document.querySelector("[data-vibe-voice]").textContent')).includes('朗读最近回答'));
  assert.equal(await ui.ev('document.querySelector(".vl-voice-popover").hidden'),true);
  assert.equal(await ui.ev('!!document.querySelector("article.qa [data-vl-speak]")'),true);
  if(neural.length){
    await ui.until('Array.from(document.querySelectorAll("[data-vibe-voice] select option")).some(x=>x.textContent.includes("Kokoro"))');
    // Direct controls: intercept only the synthetic audio payload; actual HTTP generation tested above.
    await ui.ev(`(()=>{const original=window.fetch.bind(window);window.__speechCalls=[];window.fetch=(url,opt)=>{if(url==='/api/voice/speak'){window.__speechCalls.push(JSON.parse(opt.body));return Promise.resolve(new Response(new Uint8Array(48),{headers:{'Content-Type':'audio/wav'}}));}return original(url,opt);};HTMLMediaElement.prototype.play=()=>Promise.resolve();document.querySelector('article.qa [data-vl-speak]').click();})()`);
    await ui.until('window.__speechCalls.length===1');
    const req=await ui.ev('window.__speechCalls[0]');assert.match(req.text,/后进先出/);assert.match(req.voice,/047/);assert.equal(await ui.ev('document.querySelector(".vl-voice-popover").hidden'),true);
    await ui.ev('document.querySelector("[data-vl-action=stop]").click()');
    await ui.ev(`(()=>{const text=document.querySelector('article.qa .a'),r=document.createRange();r.selectNodeContents(text);window.getSelection().removeAllRanges();window.getSelection().addRange(r);text.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));})()`);
    await ui.until('!document.getElementById("selbar").hidden && document.querySelector("[data-sb=speak]")!==null');
    await ui.ev('document.querySelector("[data-sb=speak]").click()');await ui.until('window.__speechCalls.length===2');assert.match((await ui.ev('window.__speechCalls[1]')).text,/后进先出/);
    await ui.ev('document.querySelector("[data-vl-action=stop]").click()');
  }

  await ui.shot(path.join(root,'voice-topic.png'));
  await ui.ev('document.querySelector("[data-vl-action=settings]").click()');
  await ui.until('!document.querySelector(".vl-voice-popover").hidden');
  await ui.shot(path.join(root,'voice-settings-new.png'));
  await ui.resize(390,844);
  await ui.until('innerWidth===390');
  const bounds=await ui.ev('(()=>{const b=document.querySelector(".vl-voice-popover").getBoundingClientRect();return {left:b.left,right:b.right,top:b.top,bottom:b.bottom,width:innerWidth,height:innerHeight}})()');
  assert.ok(bounds.left>=0&&bounds.right<=bounds.width&&bounds.top>=0&&bounds.bottom<=bounds.height,JSON.stringify(bounds));
  await ui.shot(path.join(root,'voice-settings-mobile.png'));
  await ui.ev('document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape"}))');
  assert.equal(await ui.ev('document.querySelector(".vl-voice-popover").hidden'),true);
  await ui.resize(1330,950);
  assert.equal((await get(base,'/personal-study/api/doc?path=qa/q1')).data.blocks[0].md,'后进先出。');
 }finally{await ui?.close(); try{await command(env,'serve.mjs','stop')}catch{}}
});
