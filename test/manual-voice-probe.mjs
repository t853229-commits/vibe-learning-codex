import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {execFileSync,spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {findBrowser} from '../platform.mjs';
import {windowsVoices,windowsSpeak} from '../voice-native.mjs';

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
async function browserSession(exe,prof,flags=[]){
const p=spawn(exe,['--headless=new','--no-first-run','--no-default-browser-check','--remote-debugging-port=0','--user-data-dir='+prof,'--window-size=1330,950',...flags,'about:blank'],{windowsHide:true,stdio:'ignore'});
let ws=null,seq=0;const pend=new Map();
try {
 for(let i=0;i<150;i++){
  try{const port=fs.readFileSync(path.join(prof,'DevToolsActivePort'),'utf8').split('\n')[0];const tabs=await (await fetch('http://127.0.0.1:'+port+'/json')).json();const page=tabs.find(t=>t.type==='page');if(page){ws=new WebSocket(page.webSocketDebuggerUrl);break;}}catch{}
  await wait(100);
 }
 if(!ws)throw new Error('headless browser did not start');
 await new Promise((r,j)=>{ws.addEventListener('open',r,{once:true});ws.addEventListener('error',j,{once:true});});
 ws.addEventListener('message',e=>{const v=JSON.parse(e.data);if(pend.has(v.id)){const q=pend.get(v.id);pend.delete(v.id);clearTimeout(q.timer);v.error?q.reject(new Error(v.error.message)):q.resolve(v.result);}});
 const send=(method,params={},timeout=5000)=>new Promise((resolve,reject)=>{const id=++seq;const timer=setTimeout(()=>{pend.delete(id);reject(new Error('CDP timeout'));},timeout);pend.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}));});
 const ev=async (expression,userGesture=false,timeout=5000)=>{const v=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture},timeout);if(v.exceptionDetails)throw new Error('browser script error: '+v.exceptionDetails.text);return v.result?.value;};
 await send('Runtime.enable');await send('Page.enable');
 const until=async(expr)=>{for(let i=0;i<100;i++){try{if(await ev(expr))return;}catch{}await wait(100);}throw new Error('UI wait timed out: '+expr);};
 const navigate=async url=>{await send('Page.navigate',{url});await until('document.readyState==="complete" && location.href==='+JSON.stringify(url));await ev('window.confirm=()=>true');};
 const shot=async f=>{const r=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(f,Buffer.from(r.data,'base64'));};
 const close=async()=>{if(ws?.readyState===WebSocket.OPEN)ws.send(JSON.stringify({id:2147483646,method:'Browser.close'}));if(p.exitCode===null){await Promise.race([new Promise(r=>p.once('exit',r)),wait(4000)]);if(p.exitCode===null)p.kill();}ws?.close();};
 return{ev,until,navigate,shot,close};
}catch(e){try{p.kill()}catch{};ws?.close();throw e;}
}

// Optional real, on-device recognition probe; only synthetic speech, never personal audio.
const lang=process.argv[2]||'en-US';
if(!['en-US','zh-CN'].includes(lang))throw Error('Use en-US or zh-CN');
const exe=findBrowser();if(!exe||!globalThis.WebSocket)throw Error('Chrome/Edge and modern Node required');
const tmp=fs.realpathSync(os.tmpdir());const root=process.env.VIBE_VOICE_PROBE_ROOT?fs.realpathSync(process.env.VIBE_VOICE_PROBE_ROOT):fs.mkdtempSync(path.join(tmp,'vibe-voice-real-'));if(path.dirname(root).toLowerCase()!==tmp.toLowerCase()||!path.basename(root).startsWith('vibe-voice-real-'))throw Error('Only a dedicated probe temp directory can be reused');
const data=path.join(root,'data'),prof=path.join(root,'profile');fs.mkdirSync(data,{recursive:true});
const voices=await windowsVoices();const v=voices.find(v=>v.lang===lang);
if(!v)throw Error('No local synthetic test voice');
const sample=lang==='zh-CN'?'Java 的栈是后进先出的数据结构。':'A stack is last in first out.';
const wav=await windowsSpeak({text:sample,voice:v.name,rate:1});const audio=path.join(root,'silent-mic.wav');const silent=Buffer.from(wav);let cursor=12;while(cursor+8<=silent.length){const n=silent.readUInt32LE(cursor+4);if(silent.toString('ascii',cursor,cursor+4)==='data'){silent.fill(0,cursor+8,Math.min(silent.length,cursor+8+n));break;}cursor+=8+n+(n%2);}fs.writeFileSync(audio,silent);
const port=await freePort(),base='http://127.0.0.1:'+port,env={...process.env,VIBE_LEARNING_HOME:data,VIBE_LEARNING_PORT:String(port),VIBE_LEARNING_NO_OPEN:'1',VIBE_LEARNING_BACKEND:'cli'};
let ui;
try{
 await command(env,'serve.mjs');
 ui=await browserSession(exe,prof,['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--use-file-for-fake-audio-capture='+audio]);
 await ui.navigate(base+'/');
 const state=await ui.ev(`(async()=>{let C=window.SpeechRecognition||window.webkitSpeechRecognition;return typeof C?.available==='function'?await C.available({langs:[${JSON.stringify(lang)}],processLocally:true}):'unavailable'})()`);
 console.log('Local recognition initial state',lang,state);
 if(state==='downloadable'){
  const result=await ui.ev(`(async()=>{const C=window.SpeechRecognition||window.webkitSpeechRecognition;return await C.install({langs:[${JSON.stringify(lang)}],processLocally:true})})()`,true,90000);
  console.log('Local pack install result',result);
 }
 const updated=await ui.ev(`(async()=>{let C=window.SpeechRecognition||window.webkitSpeechRecognition;return await C.available({langs:[${JSON.stringify(lang)}],processLocally:true})})()`);
 console.log('Local recognition after pack request:',updated);
 if(updated!=='available'){process.exitCode=2;console.log('No real recognition performed; typing fallback remains.');}
 else {
  const page=await fetch(base+'/_voice-file');assert.match(page.headers.get('permissions-policy'),/microphone=\(\)/);
  await ui.ev(`(()=>{const root=document.querySelector('[data-vibe-voice]'),select=root.querySelector('select');root.querySelector('[data-vl-action=settings]').click();select.value=${JSON.stringify(lang)};select.dispatchEvent(new Event('change'));Array.from(root.querySelectorAll('button')).find(b=>b.textContent.includes('转写音频文件')).click();})()`,true);
  await ui.until('document.querySelector("iframe[title=本地音频转写]")?.contentDocument?.querySelector("#file:not(:disabled)")');
  const policy=await ui.ev(`(()=>{const d=document.querySelector("iframe[title=本地音频转写]").contentDocument;return d.featurePolicy?.allowsFeature('microphone')===false})()`);assert.equal(policy,true);
  await ui.ev(`(()=>{const frame=document.querySelector("iframe[title=本地音频转写]"),d=frame.contentDocument,w=frame.contentWindow;const bytes=Uint8Array.from(atob(${JSON.stringify(wav.toString('base64'))}),c=>c.charCodeAt(0));const dt=new w.DataTransfer();dt.items.add(new w.File([bytes],"synthetic.wav",{type:"audio/wav"}));d.querySelector("#file").files=dt.files;d.querySelector("#start").click()})()`,true);
  const out=await ui.ev(`(async()=>{const d=document.querySelector("iframe[title=本地音频转写]").contentDocument;for(let i=0;i<200;i++){if(!d.querySelector("#start").disabled){return {text:d.querySelector("#draft").value,status:d.querySelector("#status").textContent};}await new Promise(r=>setTimeout(r,100))}return {error:'timeout',status:d.querySelector("#status").textContent}})()`,false,23000);
  if(out.text){await ui.ev('document.querySelector("iframe[title=本地音频转写]").contentDocument.querySelector("#apply").click()');await ui.until('document.getElementById("q").value.length>0');console.log('Main draft received',await ui.ev('document.getElementById("q").value'));}
  console.log('Actual local synthetic recognition:',JSON.stringify(out)); if(!out.text)process.exitCode=3;
 }
}finally{await ui?.close();try{await command(env,'serve.mjs','stop')}catch{}}
