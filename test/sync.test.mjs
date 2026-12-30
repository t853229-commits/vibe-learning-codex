import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {createSync,SyncError} from '../sync.mjs';

function fixture(){
  const base=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'vibe-sync-test-'));
  const a=path.join(base,'a'),b=path.join(base,'b'),handoff=path.join(base,'transport'),repo=path.join(base,'repo');
  for(const p of [a,b,handoff,repo])fs.mkdirSync(p);
  const A=createSync(a,{repo,learner:'本机A'}),B=createSync(b,{repo,learner:'本机B'});
  return{base,a,b,handoff,repo,A,B};
}
function write(p,v){fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,JSON.stringify(v));}
function read(p){return JSON.parse(fs.readFileSync(p,'utf8'));}
function project(root,slug,title='同步课程'){
  const d=path.join(root,slug);
  write(path.join(d,'topic.json'),{schema:2,slug,title,scope:'学习数据结构',learner:'PRIVATE_PROFILE_TEST',brief:'概念定义',starters:['如何理解'],sources:[{path:'C:\\Users\\PRIVATE_PATH_TEST\\Notes',note:'本机'},{url:'https://example.org/docs',note:'公开学习资料'}],createdAt:'2026-01-01T00:00:00.000Z'});
  qa(root,slug,'q1','第一版');
  return d;
}
function qa(root,slug,id,text){write(path.join(root,slug,'data','qa',id+'.json'),{id,at:'2026-01-01T00:00:00.000Z',q:'请解释',blocks:[{t:'text',md:text},{t:'view',kind:'draw',title:'结构',alt:'说明',svg:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"></svg>'}]});}
const qtext=(root,slug,id='q1')=>read(path.join(root,slug,'data','qa',id+'.json')).blocks[0].md;
const cfg=f=>{f.A.configure({dir:f.handoff,confirm:true});f.B.configure({dir:f.handoff,confirm:true});};
const on=(s,slug,attachments=[])=>s.projectSettings({slug,enabled:true,attachments,confirm:true});
const send=(s,slug,force=false)=>s.exportProject({slug,confirm:true,force});
const recv=(s,id,attachments=[],mode='merge')=>s.receiveProject({id,attachments,mode,confirm:true});
const pkt=(f,id)=>path.join(f.handoff,'vl-pkg-'+id+'.json');
const hash=x=>createHash('sha256').update(x).digest('hex');

test('默认本地、单独授权、只传明确主题和附件，重名独立、可信回执、重复幂等',()=>{
  const f=fixture();const d=project(f.a,'topic-a');
  project(f.a,'local-only','绝不传出');
  project(f.b,'topic-a','另一主题');
  fs.mkdirSync(path.join(d,'files'));fs.writeFileSync(path.join(d,'files','ok.md'),'公开内容');fs.writeFileSync(path.join(d,'files','local-only.md'),'LOCAL_ATTACHMENT_TEST');fs.writeFileSync(path.join(d,'files','passwords.txt'),'DO_NOT_SEND');
  assert.equal(f.A.status().topics.every(x=>!x.enabled),true);
  assert.equal(fs.existsSync(path.join(f.a,'_sync')),false);
  assert.throws(()=>f.A.configure({dir:f.a,confirm:true}),/独立普通文件夹/);
  cfg(f);
  assert.throws(()=>send(f.A,'topic-a'),/未开启同步/);
  assert.throws(()=>f.A.projectSettings({slug:'topic-a',enabled:true,attachments:[],confirm:false}),/明确确认/);
  assert.throws(()=>on(f.A,'topic-a',['files/passwords.txt']),/支持的现有附件/);
  on(f.A,'topic-a',['files/ok.md']);
  const e=send(f.A,'topic-a');const p=read(pkt(f,e.id));
  assert.equal(e.attachments,1);assert.equal(p.body.items.length,3);
  const raw=p.body.items.map(x=>Buffer.from(x.data,'base64').toString('utf8')).join('\n');
  assert.ok(raw.includes('公开内容'));assert.ok(raw.includes('https://example.org/docs'));
  for(const forbidden of ['PRIVATE_PROFILE_TEST','PRIVATE_PATH_TEST','LOCAL_ATTACHMENT_TEST','DO_NOT_SEND','绝不传出'])assert.ok(!raw.includes(forbidden));
  assert.equal(f.A.status().receipts.length,0);
  assert.equal(f.B.status().inbox.length,1);
  const r=recv(f.B,e.id,['files/ok.md']);assert.equal(r.status,'applied');assert.notEqual(r.slug,'topic-a');
  assert.equal(read(path.join(f.b,'topic-a','topic.json')).title,'另一主题');
  assert.equal(read(path.join(f.b,r.slug,'topic.json')).learner,'本机B');
  assert.equal(qtext(f.b,r.slug),'第一版');
  assert.equal(fs.readFileSync(path.join(f.b,r.slug,'files','ok.md'),'utf8'),'公开内容');
  assert.equal(fs.existsSync(path.join(f.b,r.slug,'files','local-only.md')),false);
  assert.deepEqual(f.B.status().topics.find(x=>x.slug===r.slug).selected,[]);
  assert.equal(f.A.status().receipts[0].result,'applied');
  assert.equal(f.A.status().connection,'unverified');
  assert.equal(recv(f.B,e.id,['files/ok.md']).duplicate,true);
  assert.equal(send(f.A,'topic-a').unchanged,true);
  assert.notEqual(send(f.A,'topic-a',true).id,e.id);
  f.A.projectSettings({slug:'topic-a',enabled:false});
  assert.throws(()=>send(f.A,'topic-a'),/未开启同步/);
});

test('单边变更顺序传播、双方独立问答合并、同项并发冲突保留两份',()=>{
  const f=fixture();project(f.a,'topic-a');cfg(f);on(f.A,'topic-a');
  const seed=send(f.A,'topic-a');const b=recv(f.B,seed.id).slug;
  qa(f.a,'topic-a','q1','A单边修改');
  const v2=send(f.A,'topic-a');assert.equal(recv(f.B,v2.id).status,'applied');assert.equal(qtext(f.b,b),'A单边修改');
  assert.ok(fs.readdirSync(path.join(f.b,'_sync','history')).length>0);
  qa(f.a,'topic-a','q1','A并发编辑');qa(f.b,b,'q1','B并发编辑');
  qa(f.a,'topic-a','onlyA','A新增');qa(f.b,b,'onlyB','B新增');
  const a3=send(f.A,'topic-a'),b3=send(f.B,b);
  const rb=recv(f.B,a3.id),ra=recv(f.A,b3.id);
  assert.equal(rb.status,'conflict');assert.equal(ra.status,'conflict');
  assert.deepEqual(rb.conflicts,['data/qa/q1.json']);assert.deepEqual(ra.conflicts,['data/qa/q1.json']);
  assert.equal(qtext(f.a,'topic-a'),'A并发编辑');assert.equal(qtext(f.b,b),'B并发编辑');
  assert.equal(qtext(f.a,'topic-a','onlyB'),'B新增');assert.equal(qtext(f.b,b,'onlyA'),'A新增');
  const copy=f.B.resolveConflict({id:a3.id,action:'copy',confirm:true});
  assert.equal(copy.status,'copied');assert.equal(qtext(f.b,copy.copySlug),'A并发编辑');
  assert.equal(f.B.status().topics.find(x=>x.slug===copy.copySlug).enabled,false);
  assert.ok(fs.existsSync(path.join(f.b,'_sync','inbound','vl-pkg-'+a3.id+'.json')));
  assert.equal(f.B.resolveConflict({id:a3.id,action:'copy',confirm:true}).copySlug,copy.copySlug);
});

test('乱序包不回退、本地删除不复活、关闭后拒绝合并',()=>{
  const f=fixture();project(f.a,'topic-a');cfg(f);on(f.A,'topic-a');
  const seed=send(f.A,'topic-a'),b=recv(f.B,seed.id).slug;
  qa(f.a,'topic-a','q1','第二版');const v2=send(f.A,'topic-a');
  qa(f.a,'topic-a','q1','第三版');const v3=send(f.A,'topic-a');
  recv(f.B,v3.id);recv(f.B,v2.id);assert.equal(qtext(f.b,b),'第三版');
  fs.renameSync(path.join(f.b,b,'data','qa','q1.json'),path.join(f.b,'deleted-q1.json'));
  qa(f.a,'topic-a','q1','第四版');const v4=send(f.A,'topic-a');assert.equal(recv(f.B,v4.id).status,'conflict');
  assert.equal(fs.existsSync(path.join(f.b,b,'data','qa','q1.json')),false);
  f.B.projectSettings({slug:b,enabled:false});
  qa(f.a,'topic-a','q1','第五版');const v5=send(f.A,'topic-a');
  assert.throws(()=>recv(f.B,v5.id),/关闭同步/);
  on(f.B,b);
  fs.renameSync(path.join(f.b,b),path.join(f.b,'_deleted-test'));
  assert.throws(()=>recv(f.B,v5.id),/本地已删除/);
  assert.equal(fs.existsSync(path.join(f.b,b)),false);
});

test('损坏包、越界/敏感路径及不完整写入拒绝，未选附件不接收',()=>{
  const f=fixture();const d=project(f.a,'topic-a');cfg(f);on(f.A,'topic-a');
  qa(f.a,'topic-a','bad','C:\\Users\\PRIVATE_TEST\\x.txt');
  assert.throws(()=>send(f.A,'topic-a'),/疑似凭据/);
  fs.renameSync(path.join(d,'data','qa','bad.json'),path.join(d,'bad-local.json'));
  fs.mkdirSync(path.join(d,'files'));fs.writeFileSync(path.join(d,'files','selected.md'),'资料');fs.writeFileSync(path.join(d,'files','private.md'),'C:\\Users\\PRIVATE_TEST\\secret');
  on(f.A,'topic-a',['files/private.md']);assert.throws(()=>send(f.A,'topic-a'),/疑似凭据/);
  on(f.A,'topic-a',['files/selected.md']);const e=send(f.A,'topic-a');const good=read(pkt(f,e.id));
  const malformed={...good,body:{...good.body,id:randomUUID()}};
  malformed.body.items=malformed.body.items.map((i,j)=>j===0?{...i,path:'../escape.json'}:i);
  malformed.digest=hash(Buffer.from(JSON.stringify(malformed.body)));
  write(pkt(f,malformed.body.id),malformed);
  assert.throws(()=>recv(f.B,malformed.body.id),/路径无效/);
  assert.equal(fs.existsSync(path.join(f.b,'escape.json')),false);
  const incomplete=randomUUID(),ff=pkt(f,incomplete);fs.writeFileSync(ff,'{"body":');
  assert.throws(()=>recv(f.B,incomplete),/JSON 格式损坏/);
  assert.ok(f.B.status().invalid>=2);
  const r=recv(f.B,e.id,[]);
  assert.equal(fs.existsSync(path.join(f.b,r.slug,'files','selected.md')),false);
  assert.equal(qtext(f.b,r.slug),'第一版');
});

test('明确仅导入本地副本；发出凭据/日志或其他目录均不可能由清单包含',()=>{
  const f=fixture();const d=project(f.a,'topic-a');cfg(f);on(f.A,'topic-a');
  fs.writeFileSync(path.join(f.a,'server.log'),'SECRET_LOG_TEST');write(path.join(f.a,'settings.json'),{secret:'SECRET_SETTINGS_TEST'});
  fs.mkdirSync(path.join(d,'files'));fs.writeFileSync(path.join(d,'files','ok.md'),'资料');
  on(f.A,'topic-a',['files/ok.md']);const e=send(f.A,'topic-a');const r=recv(f.B,e.id,[],'copy');
  assert.equal(r.status,'copied-local');assert.equal(f.B.status().topics.find(x=>x.slug===r.slug).enabled,false);assert.throws(()=>send(f.B,r.slug),SyncError);
  assert.ok(!JSON.stringify(read(pkt(f,e.id))).includes('SECRET_'));
});


test('自动同步需可信同项目和显式确认，双向增量、附件白名单、并发和关闭',()=>{
 const f=fixture(),d=project(f.a,'topic-a');project(f.a,'private-local');cfg(f);on(f.A,'topic-a');
 fs.mkdirSync(path.join(d,'files'));fs.writeFileSync(path.join(d,'files','safe.md'),'safe');fs.writeFileSync(path.join(d,'files','extra.md'),'excluded');
 on(f.A,'topic-a',['files/safe.md']);
 const seed=send(f.A,'topic-a'),b=recv(f.B,seed.id,['files/safe.md']).slug;
 const peerA=f.A.status().deviceId,peerB=f.B.status().deviceId;
 assert.throws(()=>f.A.autoSettings({slug:'topic-a',enabled:true,peer:randomUUID(),confirm:true}),SyncError);
 assert.throws(()=>f.A.autoSettings({slug:'topic-a',enabled:true,peer:peerB,confirm:false}),SyncError);
 f.A.autoSettings({slug:'topic-a',enabled:true,peer:peerB,attachments:[],confirm:true});
 f.B.autoSettings({slug:b,enabled:true,peer:peerA,attachments:['files/safe.md'],confirm:true});
 const tick=()=>{f.A.autoTick();f.B.autoTick();};
 for(let i=0;i<4;i++)tick();
 qa(f.a,'topic-a','a2','A addition');qa(f.b,b,'b2','B addition');fs.writeFileSync(path.join(d,'files','safe.md'),'new safe');
 for(let i=0;i<8;i++)tick();
 assert.equal(qtext(f.b,b,'a2'),'A addition');assert.equal(qtext(f.a,'topic-a','b2'),'B addition');
 assert.equal(fs.readFileSync(path.join(f.b,b,'files','safe.md'),'utf8'),'new safe');
 assert.equal(fs.existsSync(path.join(f.b,b,'files','extra.md')),false);
 assert.ok(!f.B.status().topics.some(x=>x.slug==='private-local'));
 qa(f.a,'topic-a','q1','concurrent A');qa(f.b,b,'q1','concurrent B');
 for(let i=0;i<8;i++)tick();
 assert.equal(qtext(f.a,'topic-a'),'concurrent A');assert.equal(qtext(f.b,b),'concurrent B');
 assert.ok(f.A.status().conflicts.some(x=>x.status==='open'));assert.ok(f.B.status().conflicts.some(x=>x.status==='open'));
 f.B.projectSettings({slug:b,enabled:false});assert.equal(f.B.status().topics.find(x=>x.slug===b).automatic,null);
 qa(f.a,'topic-a','a3','post disable');qa(f.b,b,'b3','post disable');
 for(let i=0;i<5;i++)tick();
 assert.equal(fs.existsSync(path.join(f.b,b,'data','qa','a3.json')),false);assert.equal(fs.existsSync(path.join(f.a,'topic-a','data','qa','b3.json')),false);
});

test('后台模式不会自动接收陌生项目，切换目录取消已有信任绑定',()=>{
 const f=fixture();project(f.a,'topic-a');cfg(f);on(f.A,'topic-a');
 const seed=send(f.A,'topic-a'),b=recv(f.B,seed.id).slug;
 f.B.autoSettings({slug:b,enabled:true,peer:f.A.status().deviceId,confirm:true});
 project(f.a,'other');on(f.A,'other');send(f.A,'other');
 for(let i=0;i<4;i++)f.B.autoTick();
 assert.ok(!f.B.status().topics.some(x=>x.slug==='other'));assert.ok(f.B.status().inbox.some(x=>!x.knownSlug));
 const next=path.join(f.base,'new-transport');fs.mkdirSync(next);
 f.B.configure({dir:next,confirm:true});assert.equal(f.B.status().topics.find(x=>x.slug===b).automatic,null);
 fs.mkdirSync(path.join(next,'vl-pkg-'+randomUUID()+'.json'));
 assert.throws(()=>f.B.configure({dir:next,confirm:true}),SyncError);
});
