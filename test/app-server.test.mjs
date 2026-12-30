import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {prepareAppServerHome,verifyAppServerHome} from '../app-server-home.mjs';
import {startAppServer} from '../app-server-agent.mjs';

const here=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const work=path.join(here,'work');
fs.mkdirSync(work,{recursive:true});
function mockRun(scenario,{home:configuredHome}={}){
  const root=fs.mkdtempSync(path.join(work,'rpc-'));
  const home=configuredHome||prepareAppServerHome(path.join(root,'home'));
  const marker=path.join(root,'submitted');
  let child,stream='',deltas=0,first=0,statuses=[];
  const run=startAppServer({prompt:'synthetic test',tools:'none',
    onDelta:d=>{stream+=d;deltas++;first ||= Date.now();},
    onStatus:(s,reset)=>{statuses.push({s,reset});if(reset)stream='';}
  },{home,tempRoot:root,baseEnv:{...process.env,VIBE_LEARNING_EFFORT:'low',VIBE_LEARNING_WEB_SEARCH:'disabled'},
    spawn:(args,opts)=>{child=spawn(process.execPath,[path.join(here,'test','fixtures','app-server-mock.mjs'),scenario,marker],opts);return child;}});
  return {run,marker,get stream(){return stream},get deltas(){return deltas},get first(){return first},statuses,get child(){return child}};
}
test('RPC sends real incremental answer, supports multiple message phases and no duplicate final text',async()=>{
  for(const s of ['stream','duplicate']){
    const m=mockRun(s);const r=await m.run.done;
    assert.equal(r.error,undefined);
    assert.equal(r.model,'mock-model');
    assert.ok(m.deltas>1);
    assert.ok(m.first<Date.now());
    assert.equal(r.text,m.stream);
    const blocks=r.text.split('\n').map(x=>JSON.parse(x));
    assert.equal(blocks.length,2);
    assert.equal(blocks[0].md,'先进先出');
    assert.equal(blocks[1].kind,'draw');
    assert.ok(!r.text.includes('thinking'));
    assert.notEqual(m.child.exitCode,null);
    if(s==='duplicate')assert.ok(m.statuses.some(x=>x.reset));
  }
});
test('invalid effective configuration, MCP, unsafe thread or missing login fail before any prompt',async()=>{
  for(const [scenario,error] of [['unsafe-config','isolation_failed'],['unsafe-mcp','isolation_failed'],['unsafe-thread','isolation_failed'],['unauthenticated','session_expired']]){
    const m=mockRun(scenario);const r=await m.run.done;
    assert.equal(r.error,error);assert.ok(!fs.existsSync(m.marker));assert.equal(m.deltas,0);
  }
});
test('unexpected tool and server approval requests terminate; failed/incomplete turns never succeed',async()=>{
  for(const [scenario,error] of [['forbidden-tool','isolation_failed'],['server-request','isolation_failed'],['failed','rate_limited'],['early-exit','upstream_error']]){
    const m=mockRun(scenario);const r=await m.run.done;
    assert.equal(r.error,error);assert.ok(fs.existsSync(m.marker));
    assert.notEqual(m.child.exitCode,null);
  }
});
test('cancel active turn via turn/interrupt and close child process',async()=>{
  const m=mockRun('cancel');
  for(let i=0;i<100&&!m.first;i++)await new Promise(r=>setTimeout(r,10));
  assert.ok(m.first);
  m.run.kill();const r=await m.run.done;
  assert.equal(r.error,'cancelled');
  assert.match(fs.readFileSync(m.marker,'utf8'),/interrupted/);
  assert.notEqual(m.child.exitCode,null);
});
test('dedicated home never overwrites changed config or loads extra user instructions',async()=>{
  const r=fs.mkdtempSync(path.join(work,'home-check-'));
  const home=prepareAppServerHome(path.join(r,'home'));
  fs.writeFileSync(path.join(home,'AGENTS.md'),'not allowed');
  assert.throws(()=>verifyAppServerHome(home),/额外指令/);
  const m=mockRun('stream',{home});
  assert.equal((await m.run.done).error,'isolation_failed');
  assert.equal(m.child,undefined);
  fs.writeFileSync(path.join(home,'config.toml'),'changed');
  assert.throws(()=>prepareAppServerHome(home),/配置已变化/);
  assert.equal(fs.readFileSync(path.join(home,'config.toml'),'utf8'),'changed');
});
