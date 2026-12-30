import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import {spawnCodex} from './platform.mjs';
import {appServerEnvironment,appServerHome,disabledFeatures} from './app-server-home.mjs';
import {SYSTEM,errorCode} from './codex-agent.mjs';

const CLIENT = {name:'vibe-learning-codex',title:'Vibe Learning Codex',version:'0.2.0'};
const SAFE_ITEMS = new Set(['userMessage','agentMessage','reasoning','plan','contextCompaction']);
const failIsolation = message => Object.assign(new Error(message),{code:'isolation_failed'});
const pathEqual = (a,b) => typeof a==='string' && typeof b==='string' && (process.platform==='win32'
  ? path.resolve(a).toLowerCase()===path.resolve(b).toLowerCase() : path.resolve(a)===path.resolve(b));
const empty = v => v==null || (Array.isArray(v) ? v.length===0 : typeof v==='object' ? Object.keys(v).length===0 : v==='');

export function webMode(tools,requested='disabled') {
  if(!['disabled','cached'].includes(requested)) throw new Error('VIBE_LEARNING_WEB_SEARCH must be disabled or cached');
  return tools==='none'?'disabled':requested;
}
export function appServerArgs({web='disabled'}={}) {
  if(!['disabled','cached'].includes(web)) throw new Error('Unsupported web search mode');
  return ['app-server','--stdio','--strict-config','--config','web_search='+JSON.stringify(web)];
}

// Inspect only effective values required for our isolated tutor, never log config payloads.
export function verifyEffectiveConfig(response,web) {
  const c=response?.config;
  if (!c || c.approval_policy!=='never' || c.sandbox_mode!=='read-only' ||
      c.model_provider!=='openai' || c.forced_login_method!=='chatgpt' ||
      c.cli_auth_credentials_store!=='keyring' || c.web_search!==web ||
      c.project_doc_max_bytes!==0 || c.agents?.enabled!==false ||
      !disabledFeatures.every(f=>c.features?.[f]===false) ||
      c.features?.skip_host_skill_discovery!==true ||
      !empty(c.mcp_servers) || !empty(c.hooks) || !empty(c.plugins) ||
      !empty(c.notify) || !empty(c.instructions) || !empty(c.developer_instructions) ||
      !empty(c.model_instructions_file) || !empty(c.openai_base_url) ||
      (!empty(c.chatgpt_base_url) && c.chatgpt_base_url!=='https://chatgpt.com/backend-api/') || !empty(c.model_providers)) {
    throw failIsolation('App Server 有效配置未满足隔离要求，拒绝提交学习问题。请使用明确的 CLI 模式或检查专用配置。');
  }
}
export function verifyThread(thread,cwd) {
  if (!thread?.thread?.id || thread.approvalPolicy!=='never' ||
      thread.sandbox?.type!=='readOnly' || thread.sandbox?.networkAccess!==false ||
      thread.modelProvider!=='openai' || !pathEqual(thread.cwd,cwd) ||
      !Array.isArray(thread.instructionSources) || thread.instructionSources.length!==0) {
    throw failIsolation('App Server 线程权限或指令来源校验失败，不发送学习问题。');
  }
}

// Small JSON-RPC 2.0 stdio peer. One child process and one ephemeral thread per question.
class Peer {
  constructor(child, notification, requestFromServer, onClose) {
    this.child=child;this.index=1;this.pending=new Map();this.closed=false;
    const rl=readline.createInterface({input:child.stdout,crlfDelay:Infinity});
    rl.on('line',line=>{
      let o;
      try{o=JSON.parse(line)}catch{requestFromServer(null,'Invalid JSON-RPC response');return;}
      if (o&&typeof o.method==='string') {
        if(Object.hasOwn(o,'id')) {
          this.send({id:o.id,error:{code:-32000,message:'Vibe Learning rejects tool and permission requests'}}).catch(()=>{});
          requestFromServer(o.method,'Unexpected app-server request');
        } else notification(o.method,o.params||{});
      } else if(o&&Object.hasOwn(o,'id')&&this.pending.has(o.id)) {
        const q=this.pending.get(o.id);this.pending.delete(o.id);clearTimeout(q.timer);
        if(o.error) q.reject(new Error(String(o.error.message||'App Server request failed')));
        else q.resolve(o.result);
      }
    });
    const finish=(err)=>{
      if(this.closed)return;this.closed=true;
      for(const q of this.pending.values()){clearTimeout(q.timer);q.reject(err);}
      this.pending.clear();onClose(err);
    };
    child.on('error',e=>finish(e));
    child.on('close',code=>finish(new Error('App Server exited ('+code+')')));
    child.stdin.on('error',()=>{});
    // stderr may contain implementation diagnostics; never log or return raw contents.
    child.stderr.resume();
  }
  send(message) {
    return new Promise((resolve,reject)=>{
      if(this.closed || !this.child.stdin.writable){reject(new Error('App Server is closed'));return;}
      this.child.stdin.write(JSON.stringify({jsonrpc:'2.0',...message})+'\n',e=>e?reject(e):resolve());
    });
  }
  call(method,params,timeout=25000) {
    const id=this.index++;
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{this.pending.delete(id);reject(new Error('App Server request timed out'));},timeout);
      this.pending.set(id,{resolve,reject,timer});
      this.send({id,method,params}).catch(e=>{clearTimeout(timer);this.pending.delete(id);reject(e);});
    });
  }
  notify(method,params) {return this.send({method,params});}
}

function answerPieces(items) {
  const list=[...items.values()].filter(x=>x.phase!=='commentary'&&x.text);
  const lastFinal=list.findLast?.(x=>x.phase==='final_answer') || list.slice().reverse().find(x=>x.phase==='final_answer');
  if(lastFinal){
    const partial=list.filter(x=>x.phase==='partial_answer');
    const prefix=partial.map(x=>x.text).join('\n');
    if(prefix&&lastFinal.text.startsWith(prefix))return lastFinal.text;
    return [...partial,lastFinal].map(x=>x.text).join('\n');
  }
  const partial=list.filter(x=>x.phase==='partial_answer');
  return partial.length ? partial.map(x=>x.text).join('\n') : (list.at(-1)?.text||'');
}

export function startAppServer({prompt,tools,onDelta=()=>{},onStatus=()=>{}},
  {home=appServerHome(),spawn=spawnCodex,tempRoot=os.tmpdir(),baseEnv=process.env}={}) {
  let child,peer,scratch,threadId,turnId,model,text='',desired=null,closed=false,turnSubmitted=false;
  let settle;
  const done=new Promise(r=>{settle=r;});
  let timeout,killTimer,hardTimer,interruptTimer;
  const items=new Map();
  function clearTimers(){clearTimeout(timeout);clearTimeout(killTimer);clearTimeout(hardTimer);clearTimeout(interruptTimer);}
  function finish(result){if(closed)return;closed=true;clearTimers();try{if(scratch)fs.rmdirSync(scratch);}catch{} settle(result);}
  function hardKill(){if(!child)return;try{child.kill('SIGTERM');}catch{}}
  function shut(result,interrupt=false){
    if(desired)return;
    desired=result;
    clearTimeout(timeout);
    if(!child){finish(result);return;}
    const closeInput=()=>{
      try{child.stdin.end();}catch{}
      killTimer=setTimeout(hardKill,700);
      hardTimer=setTimeout(()=>{if(!closed){hardKill();finish(desired);}},1600);
    };
    if(interrupt&&peer&&!peer.closed&&threadId&&turnId){
      // Request proper cancellation first, with a short bounded fallback to process termination.
      let closing=false;const closeOnce=()=>{if(!closing){closing=true;clearTimeout(interruptTimer);closeInput();}};
      peer.call('turn/interrupt',{threadId,turnId},700).then(closeOnce,closeOnce);
      interruptTimer=setTimeout(closeOnce,750);
    } else if(interrupt&&turnSubmitted&&!turnId) {
      hardKill();
      hardTimer=setTimeout(()=>finish(desired),1200);
    } else closeInput();
  }
  function fail(e) {
    const message=String(e?.message||'App Server failed');
    const code=e?.code==='ENOENT'?'no_cli':e?.code==='isolation_failed'?'isolation_failed':e?.code==='session_expired'?'session_expired':errorCode(message);
    const friendly=code==='isolation_failed'?message:code==='session_expired'?'独立 App Server 尚未登录或登录失效，请运行 node app-server-setup.mjs --login。':code==='no_cli'?'找不到 Codex CLI。':'App Server 请求失败（未输出原始内部诊断）。';
    shut({error:code,message:friendly,text},true);
  }
  function render(){
    const next=answerPieces(items);
    if(next===text)return;
    if(next.startsWith(text))onDelta(next.slice(text.length));
    else {onStatus('正在整理最终回答',true);if(next)onDelta(next);}
    text=next;
  }
  function update(itemId,phase,delta,final){
    let x=items.get(itemId);
    if(!x){x={phase:null,text:''};items.set(itemId,x);}
    if(typeof phase==='string')x.phase=phase;
    if(typeof final==='string')x.text=final;
    else if(typeof delta==='string')x.text+=delta;
    render();
  }
  function accept(p){
    if(!turnSubmitted || p.threadId!==threadId)return false;
    const id=p.turnId||p.turn?.id;
    if(typeof id!=='string'||!id)return false;
    if(!turnId)turnId=id;
    if(turnId!==id){fail(failIsolation('App Server 收到不属于当前轮次的事件。'));return false;}
    return true;
  }
  let mode;
  function notification(method,p){
    if(desired||closed)return;
    if(method==='turn/started'&&accept(p))return;
    if(method==='item/agentMessage/delta'&&accept(p)){
      if(typeof p.itemId!=='string'||typeof p.delta!=='string'){fail(failIsolation('App Server 文本事件格式不兼容。'));return;}
      update(p.itemId,null,p.delta);return;
    }
    if((method==='item/started'||method==='item/completed')&&accept(p)){
      const i=p.item;
      if(!i||typeof i.id!=='string'){fail(failIsolation('App Server 项目事件格式不兼容。'));return;}
      if(i.type==='agentMessage')update(i.id,i.phase,null,method==='item/completed'?i.text:undefined);
      else if(i.type==='webSearch'&&mode==='cached'){if(method==='item/started')onStatus('正在查资料',false);}
      else if(!SAFE_ITEMS.has(i.type)){fail(failIsolation('App Server 请求了未授权的工具：'+i.type+'。已中断。'));}
      return;
    }
    if(method==='turn/completed'&&accept(p)){
      if(p.turn?.status==='completed'){
        for(const i of p.turn.items||[]){
          if(i.type==='agentMessage')update(i.id,i.phase,null,i.text);
          else if(!SAFE_ITEMS.has(i.type)&&!(i.type==='webSearch'&&mode==='cached')){fail(failIsolation('App Server 返回了未授权工具事件。'));return;}
        }
        if(text)shut({text,model:model||'Codex App Server'});else fail(new Error('App Server returned no answer'));
      } else if(p.turn?.status==='interrupted')shut({error:'cancelled',text},true);
      else fail(new Error(String(p.turn?.error?.message||'App Server turn failed')));
      return;
    }
    // Error notifications include the thread and turn; transient retries should not discard a valid stream.
    if(method==='error'&&p.willRetry===false&&accept(p))fail(new Error(String(p.error?.message||'App Server turn failed')));
  }
  async function run(){
    try{
      mode=webMode(tools,baseEnv.VIBE_LEARNING_WEB_SEARCH||'disabled');
      const effort=baseEnv.VIBE_LEARNING_EFFORT||'medium';
      if(!['low','medium','high','xhigh'].includes(effort))throw new Error('Invalid reasoning effort');
      const env=appServerEnvironment(baseEnv,home);
      // Create an empty private CWD, not the repo or a learner's project.
      scratch=fs.mkdtempSync(path.join(tempRoot,'vibe-learning-app-server-'));
      child=spawn(appServerArgs({web:mode}),{cwd:scratch,env,stdio:['pipe','pipe','pipe']});
      peer=new Peer(child,notification,(method)=>{
        const e=method==='account/chatgptAuthTokens/refresh'?Object.assign(new Error('Login expired'),{code:'session_expired'}):failIsolation('App Server 收到未授权的服务端请求。');
        fail(e);
      },err=>{
        if(desired)finish(desired);
        else {const code=err?.code==='ENOENT'?'no_cli':errorCode(err?.message);finish({error:code,message:'App Server 连接提前关闭。',text});}
      });
      timeout=setTimeout(()=>shut({error:'network',message:'App Server 请求超时。',text},true),300000);
      const init=await peer.call('initialize',{clientInfo:CLIENT,capabilities:{}});
      if(desired)return;
      if(!pathEqual(init?.codexHome,env.CODEX_HOME))throw failIsolation('App Server 使用了非专用登录目录。');
      await peer.notify('initialized');
      verifyEffectiveConfig(await peer.call('config/read',{cwd:scratch,includeLayers:false}),mode);
      if(desired)return;
      const account=await peer.call('account/read',{refreshToken:false});
      if(account?.account?.type!=='chatgpt'||account.requiresOpenaiAuth!==true)throw Object.assign(new Error('No ChatGPT account in dedicated profile'),{code:'session_expired'});
      if(desired)return;
      const t=await peer.call('thread/start',{cwd:scratch,ephemeral:true,sandbox:'read-only',approvalPolicy:'never',modelProvider:'openai',...(baseEnv.VIBE_LEARNING_MODEL?{model:baseEnv.VIBE_LEARNING_MODEL}:{}),developerInstructions:SYSTEM});
      verifyThread(t,scratch);
      if(desired)return;
      threadId=t.thread.id;model=t.model;turnSubmitted=true;
      const r=await peer.call('turn/start',{threadId,input:[{type:'text',text:prompt}],effort,approvalPolicy:'never',sandboxPolicy:{type:'readOnly',networkAccess:false},cwd:scratch});
      if(desired)return;
      if(typeof r?.turn?.id!=='string'||(turnId&&turnId!==r.turn.id))throw failIsolation('App Server 轮次响应不匹配。');
      turnId=r.turn.id;
    }catch(e){if(!desired&&!closed)fail(e);}
  }
  run();
  return {done,kill:()=>shut({error:'cancelled',text},true),forceKill:hardKill};
}
