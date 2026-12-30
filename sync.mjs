import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SLUG=/^[a-z0-9-]{1,80}$/;
const QA=/^[A-Za-z0-9_-]{1,80}$/;
const goodSlug=s=>typeof s==='string'&&SLUG.test(s)&&!['constructor','prototype'].includes(s);
const HEX=/^[a-f0-9]{64}$/;
const ATT=/\.(md|txt|csv|json|png|jpe?g|webp|gif|pdf)$/i;
const SENSITIVE_NAME=/(?:^|[._-])(?:credentials?|secrets?|tokens?|passwords?|auth|id_rsa|id_ed25519|privatekey|logs?|profile|settings|keyring|keystore|api[-_]?key)(?:[._-]|$)/i;
const DANGER=/(?:(?:^|[\s"'(=:])[A-Za-z]:[\\/]|file:\/\/|\\\\[^\s\\]+\\|(?:^|[\s"'(=])\/(?:Users|home|etc|var|tmp|mnt|Volumes|private|root|opt|srv)\/|-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----|\bsk-[A-Za-z0-9_-]{18,}|\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|\bBearer\s+[A-Za-z0-9_.-]{16,}|(?:password|secret|auth_token|access_token|client_secret|api[_ -]?key|密码)\s*[:=：]\s*["']?[^\s"'<>]{10,}|https?:\/\/(?:127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|localhost(?::|\/)|169\.254\.))/i;
const BAD_KEY=/^(?:__proto__|constructor|prototype|password|secret|token|access_token|refresh_token|client_secret|api_key|authorization|cookie|credential|localPath|absolutePath|video|raw)$/i;
const TOPIC_FIELDS=['title','scope','brief','starters'];
const QA_FIELDS=['id','at','q','thread','anchor','retell','near','color','blocks','interrupted','marks','qmarks'];
const MAX_ITEM=4*1024*1024,MAX_TOTAL=12*1024*1024,MAX_PACKET=18*1024*1024,MAX_ITEMS=500,MAX_SCAN=300,MAX_ANCESTORS=96;
const PKG_RE=/^vl-pkg-([0-9a-f-]{36})\.json$/i, ACK_RE=/^vl-ack-([0-9a-f]{32})\.json$/i;
const hash=b=>createHash('sha256').update(b).digest('hex');
const jsonBytes=x=>Buffer.from(JSON.stringify(x),'utf8');
const plain=x=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype;
const norm=p=>process.platform==='win32'?path.resolve(p).toLowerCase():path.resolve(p);
const same=(a,b)=>norm(a)===norm(b);
const within=(a,b)=>same(a,b)||norm(a).startsWith(norm(b)+path.sep);
export class SyncError extends Error {constructor(code,message){super(message);this.code=code;}}
const fail=(code,message)=>{throw new SyncError(code,message);};
const ensure=(test,code,msg)=>{if(!test)fail(code,msg);};

function regular(p,kind='file'){
  let s;try{s=fs.lstatSync(p)}catch(e){if(e.code==='ENOENT')return false;throw e;}
  ensure(!s.isSymbolicLink()&&(kind==='file'?s.isFile():s.isDirectory()),'unsafe_path','同步拒绝链接、联接点或不支持的文件类型。');
  return true;
}
function verifyDir(p){
  ensure(regular(p,'dir'),'directory','同步目录不存在。请先新建一个专用本地目录。');
  ensure(same(fs.realpathSync(p),p),'unsafe_path','同步目录不能经过链接或联接点。');
  return p;
}
function makeDir(p){
  if(!fs.existsSync(p))fs.mkdirSync(p,{recursive:true});
  verifyDir(p);return p;
}
function writeAtomic(file,data,{exclusive=false}={}){
  verifyDir(path.dirname(file));
  if(fs.existsSync(file)){
    regular(file);
    if(exclusive)fail('exists','同步文件已存在，不覆盖。');
  }
  const tmp=path.join(path.dirname(file),'.vl-tmp-'+randomUUID());
  let fd;
  try{fd=fs.openSync(tmp,'wx');fs.writeFileSync(fd,data);fs.fsyncSync(fd);fs.closeSync(fd);fd=null;
    if(exclusive&&fs.existsSync(file))fail('exists','同步文件已存在，不覆盖。');
    fs.renameSync(tmp,file);
  }finally{if(fd!=null)fs.closeSync(fd);try{if(fs.existsSync(tmp))fs.unlinkSync(tmp);}catch{}}
}
function readBytes(file,max=MAX_ITEM){
  ensure(regular(file),'missing','同步文件不存在。');
  const n=fs.statSync(file).size;
  ensure(n<=max,'too_large','同步文件超出大小限制。');
  const data=fs.readFileSync(file);ensure(data.length<=max,'too_large','同步文件超出大小限制。');return data;
}
function parseBytes(bytes){try{return JSON.parse(bytes.toString('utf8'));}catch{fail('invalid_json','同步 JSON 格式损坏，未接收。');}}
function readObj(file,max){return parseBytes(readBytes(file,max));}
function safeString(s){
  ensure(typeof s==='string'&&s.length<=MAX_ITEM,'content','同步文字超出限制。');
  ensure(!DANGER.test(s),'sensitive','检测到疑似凭据或本机/内网地址。为保护隐私，此主题或附件暂不能同步，请先在本地整理。');
  return s;
}
function safeValue(v,depth=0){
  ensure(depth<=25,'content','同步数据嵌套过深。');
  if(typeof v==='string')return safeString(v);
  if(v===null||typeof v==='boolean'||(typeof v==='number'&&Number.isFinite(v)))return v;
  if(Array.isArray(v)){ensure(v.length<=MAX_ITEMS*4,'content','同步数组超出限制。');return v.map(x=>safeValue(x,depth+1));}
  ensure(plain(v),'content','同步 JSON 字段类型不支持。');
  const out={};
  for(const [k,x]of Object.entries(v)){
    ensure(k.length<=120&&!BAD_KEY.test(k),'sensitive','检测到敏感或不支持的同步字段，已阻止。');
    if(k==='path'||k==='src'){
      // Only relative attachment links are supported in a lesson block.
      ensure(typeof x==='string'&&validAttachment(x),'unsafe_path','同步内容含非相对附件路径。');
    }
    if(k==='svg'&&typeof x==='string')ensure(!/\b(?:href|src)\s*=\s*["']\s*data:|<script\b/i.test(x),'content','同步图解含不支持的内嵌资源。');
    out[k]=safeValue(x,depth+1);
  }
  return out;
}
function safeUrl(s){
  try{
    const u=new URL(s);
    if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.hostname==='localhost'||/\.(?:local|internal|lan)$/i.test(u.hostname)||DANGER.test(String(u)))return null;
    if(u.hostname.includes(':')||/^\d+(?:\.\d+){3}$/.test(u.hostname))return null;
    if(u.search||u.hash)return null; // query/fragment may include credentials or session URLs
    return u.toString();
  }catch{return null;}
}
function topicPayload(t){
  ensure(plain(t)&&t.schema===2&&typeof t.title==='string','topic','不支持此主题格式。');
  ensure(!t.course,'course','课程视频及绝对本机资料路径暂不支持同步。');
  ensure(!t.preparing,'preparing','主题正在开题，稍后再同步。');
  const out={schema:2};
  for(const k of TOPIC_FIELDS){
    if(k==='starters'){if(t[k]!=null){ensure(Array.isArray(t[k])&&t[k].every(x=>typeof x==='string'),'content','起步问题格式异常。');out[k]=safeValue(t[k]);}}
    else if(t[k]!=null){ensure(typeof t[k]==='string','content','主题字段格式异常。');out[k]=safeString(t[k]);}
  }
  if(typeof t.createdAt==='string'&&Number.isFinite(Date.parse(t.createdAt)))out.createdAt=t.createdAt;
  out.sources=Array.isArray(t.sources)?t.sources.flatMap(s=>{
    const u=typeof s?.url==='string'?safeUrl(s.url):null;
    return u?[{url:u,...(typeof s.note==='string'?{note:safeString(s.note)}:{})}]:[];
  }):[];
  return out;
}
function qaPayload(q,id){
  ensure(plain(q)&&QA.test(id)&&(!q.id||q.id===id)&&typeof q.q==='string'&&Array.isArray(q.blocks)&&!q.lesson,'qa','问答格式异常或属于不支持的课程。');
  const out={id};
  for(const k of QA_FIELDS){if(k!=='id'&&q[k]!==undefined)out[k]=safeValue(q[k]);}
  ensure(Array.isArray(out.blocks)&&out.blocks.every(b=>plain(b)&&['text','view','saved','img','fold'].includes(b.t)),'qa','问答中有不支持的图文块。');
  return out;
}
function validAttachment(s){
  if(typeof s!=='string'||s.length>350||!ATT.test(s)||s.includes('\\')||s.includes(':'))return false;
  const parts=s.split('/');
  if(parts.length<2||parts.length>6||!['files','media'].includes(parts[0]))return false;
  return parts.slice(1).every(x=>x.length>0&&x.length<=150&&!x.startsWith('.')&&!/[<>:"|?*\x00-\x1f]|[ .]$/.test(x)&&!(/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(x))&&!SENSITIVE_NAME.test(x));
}
function validRel(rel){
  return rel==='topic.json'||(typeof rel==='string'&&rel.startsWith('data/qa/')&&rel.endsWith('.json')&&QA.test(rel.slice(8,-5)))||validAttachment(rel);
}
function fileFor(project,rel,{create=false}={}){
  ensure(validRel(rel),'unsafe_path','同步包路径不在允许的主题范围。');
  let current=verifyDir(project);
  const parts=rel.split('/');
  for(const seg of parts.slice(0,-1)){
    current=path.join(current,seg);
    if(!fs.existsSync(current)){
      if(!create)return path.join(project,...parts);
      fs.mkdirSync(current);
    }
    verifyDir(current);
  }
  const f=path.join(current,parts.at(-1));
  ensure(within(f,project),'unsafe_path','同步路径超出主题目录。');
  if(fs.existsSync(f))regular(f);
  return f;
}
function dataFor(project,rel){
  const f=fileFor(project,rel);
  if(!fs.existsSync(f))return null;
  const raw=readBytes(f);
  if(rel==='topic.json')return jsonBytes(topicPayload(parseBytes(raw)));
  if(rel.startsWith('data/qa/'))return jsonBytes(qaPayload(parseBytes(raw),rel.slice(8,-5)));
  // Explicitly selected attachments are copied verbatim. Obvious text/metadata secret
  // patterns are refused; this is not a complete DLP inspection of arbitrary binaries.
  ensure(validAttachment(rel),'attachment','附件类型或文件名不支持同步。');
  ensure(!DANGER.test(raw.toString('utf8'))&&!DANGER.test(raw.toString('latin1')),'sensitive','所选附件含疑似凭据或本机路径，已阻止同步。');
  return raw;
}
function attachmentList(project){
  const out=[];
  function walk(d,prefix,depth){
    if(depth>5||out.length>=200||!fs.existsSync(d))return;
    try{verifyDir(d);}catch{return;}
    for(const entry of fs.readdirSync(d,{withFileTypes:true})){
      if(out.length>=200)break;
      const rel=prefix+'/'+entry.name,f=path.join(d,entry.name);
      if(entry.isSymbolicLink())continue;
      if(entry.isDirectory())walk(f,rel,depth+1);
      if(entry.isFile()&&validAttachment(rel)){
        const sz=fs.statSync(f).size;if(sz<=MAX_ITEM)out.push({path:rel,size:sz});
      }
    }
  }
  for(const d of ['files','media'])walk(path.join(project,d),d,0);
  return out.sort((a,b)=>a.path.localeCompare(b.path));
}
function stateEmpty(){return{version:1,deviceId:randomUUID(),transport:null,projects:{},exports:{},applied:{},conflicts:{}}}
function stateValid(s){return plain(s)&&s.version===1&&UUID.test(s.deviceId)&&plain(s.projects)&&plain(s.exports)&&plain(s.applied)&&plain(s.conflicts);}
function itemVersion(p,rel,data){
  const h=hash(data),cur=p.heads[rel];
  if(cur&&cur.hash===h)return cur;
  const ancestors=cur?[cur.version,...cur.ancestors].slice(0,MAX_ANCESTORS):[];
  const head={hash:h,version:randomUUID(),ancestors};p.heads[rel]=head;return head;
}
function forkHeads(local,remote){
  const version=[local.version,remote.version].sort()[0];
  return {hash:local.hash,version,ancestors:[...new Set([local.version,remote.version,...local.ancestors,...remote.ancestors])].filter(x=>x!==version).sort().slice(0,MAX_ANCESTORS)};
}
const exactKeys=(obj,keys)=>Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k));
function verifiedBundle(file){
  const packet=readObj(file,MAX_PACKET),b=packet?.body;
  ensure(plain(packet)&&exactKeys(packet,['body','digest'])&&plain(b)&&exactKeys(b,['format','id','project','sender','slug','at','items'])&&packet.digest===hash(jsonBytes(b))&&HEX.test(packet.digest),'checksum','同步包校验失败，未接收。');
  ensure(b.format==='vibe-sync-1'&&UUID.test(b.id)&&UUID.test(b.project)&&UUID.test(b.sender)&&goodSlug(b.slug)&&typeof b.at==='string'&&Number.isFinite(Date.parse(b.at))&&Array.isArray(b.items)&&b.items.length>0&&b.items.length<=MAX_ITEMS,'manifest','同步包清单无效。');
  const m=PKG_RE.exec(path.basename(file));ensure(m&&m[1]===b.id,'manifest','同步包名称与清单不符。');
  const seen=new Set();let total=0,topic=null;
  const items=b.items.map(i=>{
    ensure(plain(i)&&exactKeys(i,['path','hash','version','ancestors','size','data'])&&validRel(i.path)&&!seen.has(i.path.toLowerCase())&&HEX.test(i.hash)&&UUID.test(i.version)&&Array.isArray(i.ancestors)&&i.ancestors.length<=MAX_ANCESTORS&&i.ancestors.every(x=>UUID.test(x)&&x!==i.version)&&new Set(i.ancestors).size===i.ancestors.length&&typeof i.data==='string'&&Number.isSafeInteger(i.size)&&i.size>=0,'manifest','同步包项目清单、版本或路径无效。');
    seen.add(i.path.toLowerCase());
    const data=Buffer.from(i.data,'base64');total+=data.length;
    ensure(data.toString('base64')===i.data&&data.length===i.size&&data.length<=MAX_ITEM&&total<=MAX_TOTAL&&hash(data)===i.hash,'checksum','同步包文件损坏或超限。');
    if(i.path==='topic.json'){
      const t=parseBytes(data);topic=topicPayload(t);
      ensure(jsonBytes(topic).equals(data),'content','同步主题含未允许的私有字段。');
    }else if(i.path.startsWith('data/qa/')){
      ensure(jsonBytes(qaPayload(parseBytes(data),i.path.slice(8,-5))).equals(data),'content','同步问答含未允许字段。');
    }else{
      ensure(!DANGER.test(data.toString('utf8'))&&!DANGER.test(data.toString('latin1')),'sensitive','同步附件检测到疑似凭据或本机路径，已拒绝。');
    }
    return {...i,bytes:data};
  });
  ensure(topic,'manifest','同步包缺少主题。');
  return{packet,body:b,items,topic};
}
function storedPacket(v){return jsonBytes(v.packet);}
export function createSync(root,{repo=process.cwd(),learner='学习者未提供本机个人资料。',busy=()=>false}={}){
  root=path.resolve(root);repo=path.resolve(repo);
  const local=path.join(root,'_sync'), stateFile=path.join(local,'state.json');
  function state(){
    if(!fs.existsSync(stateFile))return null;
    verifyDir(local);const s=readObj(stateFile,MAX_PACKET);ensure(stateValid(s),'state','本机同步索引损坏，请备份后修复，不会覆盖。');return s;
  }
  function save(s){makeDir(local);writeAtomic(stateFile,jsonBytes(s));}
  function mutate(fn){
    makeDir(local);const lock=path.join(local,'operation.lock');let fd;
    try{fd=fs.openSync(lock,'wx');}catch(e){if(e.code==='EEXIST')fail('locked','同步操作正在进行或上次中断，请关闭学习服务后检查本机 _sync/operation.lock。');throw e;}
    try{fs.writeFileSync(fd,String(process.pid));const s=state()||stateEmpty();return fn(s);}
    finally{fs.closeSync(fd);try{fs.unlinkSync(lock);}catch{}}
  }
  function transport(s){
    ensure(typeof s.transport==='string','transport','请先选择独立的本地同步传输目录。');
    let p=path.resolve(s.transport);
    ensure(path.isAbsolute(s.transport)&&!same(p,path.parse(p).root)&&!within(p,root)&&!within(root,p)&&!within(p,repo)&&!within(repo,p)&&!/(?:^|[\\/])\.(?:codex|git|ssh|claude)(?:[\\/]|$)/i.test(p)&&!/^\\\\/.test(p),'unsafe_path','传输目录必须是项目、资料和账号配置之外的本机独立普通文件夹。');
    verifyDir(p);
    const allowed = n => PKG_RE.test(n)||ACK_RE.test(n)||/^\.vl-tmp-[0-9a-f-]+$/i.test(n)||['.stfolder','.stignore','.stversions'].includes(n)||/^\.syncthing\.vl-(?:pkg|ack)-[0-9a-f-]+\.json\.tmp$/i.test(n);
    for(const n of fs.readdirSync(p)){
      ensure(allowed(n),'transport_contents','传输目录含非同步文件，请使用专用目录。');
      const f=path.join(p,n);
      const st=fs.lstatSync(f);
      ensure(!st.isSymbolicLink()&&(['.stfolder','.stversions'].includes(n)?st.isDirectory():st.isFile()),'unsafe_path','传输目录含不安全文件类型。');
    }
    ensure(fs.readdirSync(p).every(allowed),'transport_contents','传输目录含其他文件，不是专用目录。为避免误共享，请改用单独的空目录。');
    return p;
  }
  function proj(slug){ensure(goodSlug(slug),'slug','主题标识无效。');const d=verifyDir(path.join(root,slug));ensure(regular(path.join(d,'topic.json')),'topic','主题不存在。');return d;}
  function entry(s,slug,create=false){
    let p=Object.hasOwn(s.projects,slug)?s.projects[slug]:undefined;
    if(!p&&create){p={id:randomUUID(),enabled:false,attachments:[],heads:{}};s.projects[slug]=p;}
    return p;
  }
  function configure({dir,confirm}={}){
    ensure(confirm===true&&typeof dir==='string'&&path.isAbsolute(dir),'consent','请明确确认专用目录只用于自己的两台设备。');
    return mutate(s=>{const next=path.resolve(dir),changed=!s.transport||!same(s.transport,next);
      s.transport=next;const folder=transport(s);
      for(const name of fs.readdirSync(folder).filter(n=>PKG_RE.test(n)))verifiedBundle(path.join(folder,name));
      if(changed)for(const p of Object.values(s.projects))delete p.automatic;
      save(s);return{configured:true};});
  }
  function projectSettings({slug,enabled,attachments,confirm}={}){
    const d=proj(slug);
    ensure(typeof enabled==='boolean','settings','必须明确开启或关闭主题同步。');
    if(enabled)ensure(confirm===true,'consent','开启前请明确确认该主题不含工作/私密资料。');
    const t=readObj(path.join(d,'topic.json'));
    if(enabled)ensure(!t.course,'course','课程项目暂不支持同步。');
    return mutate(s=>{
      const p=entry(s,slug,true);
      if(attachments!==undefined){
        ensure(Array.isArray(attachments)&&attachments.length<=200,'attachment','附件白名单无效。');
        const avail=new Set(attachmentList(d).map(x=>x.path));
        ensure(attachments.every(x=>avail.has(x)),'attachment','只允许选择列表中支持的现有附件。');
        p.attachments=[...new Set(attachments)].sort();
      }
      p.enabled=enabled;if(!enabled)delete p.automatic;save(s);
      return{enabled:p.enabled,attachments:p.attachments};
    });
  }
  function exportProject({slug,confirm,force=false}={}){
    ensure(confirm===true,'consent','请确认生成此主题同步包，不发送其他主题或未选附件。');
    const d=proj(slug);
    ensure(!busy(slug),'busy','此主题正在学习问答，请结束当前回答后同步。');
    return mutate(s=>{
      const p=entry(s,slug);ensure(p?.enabled,'local_only','此主题未开启同步。');
      const outDir=transport(s);
      const rels=['topic.json'];
      const qaDir=path.join(d,'data','qa');
      if(fs.existsSync(qaDir)){verifyDir(path.join(d,'data'));verifyDir(qaDir);
        for(const n of fs.readdirSync(qaDir).sort()){if(n.endsWith('.json')&&QA.test(n.slice(0,-5)))rels.push('data/qa/'+n);}
      }
      const avail=new Set(attachmentList(d).map(x=>x.path));
      ensure(p.attachments.every(x=>avail.has(x)),'attachment','某个白名单附件已经不存在或超限，请先更新附件选择。');
      rels.push(...p.attachments);
      ensure(rels.length<=MAX_ITEMS&&new Set(rels.map(x=>x.toLowerCase())).size===rels.length,'too_large','主题的文件太多或有重名冲突。');
      let total=0;
      const items=rels.map(rel=>{
        const data=dataFor(d,rel);ensure(data!==null,'missing','要同步的项目文件已经改变。');
        total+=data.length;ensure(total<=MAX_TOTAL,'too_large','单个同步包超过12 MiB原始数据限额。');
        const v=itemVersion(p,rel,data);return{path:rel,...v,size:data.length,data:data.toString('base64')};
      });
      const snapshot=hash(jsonBytes(items));
      const prev=p.lastExport&&s.exports[p.lastExport];
      if(force!==true&&prev?.snapshot===snapshot&&fs.existsSync(path.join(outDir,'vl-pkg-'+prev.id+'.json'))){
        const verified=verifiedBundle(path.join(outDir,'vl-pkg-'+prev.id+'.json'));
        ensure(verified.packet.digest===prev.digest,'checksum','旧同步包已变更，不会覆盖。');
        save(s);return{unchanged:true,id:prev.id,digest:prev.digest,at:prev.at};
      }
      const body={format:'vibe-sync-1',id:randomUUID(),project:p.id,sender:s.deviceId,slug,at:new Date().toISOString(),items};
      const packet={body,digest:hash(jsonBytes(body))};const bytes=jsonBytes(packet);
      ensure(bytes.length<=MAX_PACKET,'too_large','同步包超出18 MiB封装上限。');
      writeAtomic(path.join(outDir,'vl-pkg-'+body.id+'.json'),bytes,{exclusive:true});
      s.exports[body.id]={id:body.id,slug,digest:packet.digest,at:body.at,snapshot};
      p.lastExport=body.id;save(s);
      return{id:body.id,digest:packet.digest,at:body.at,items:items.length,attachments:p.attachments.length};
    });
  }
  function incoming(s,id){
    ensure(UUID.test(String(id)),'packet','同步包标识无效。');
    const v=verifiedBundle(path.join(transport(s),'vl-pkg-'+id+'.json'));
    ensure(v.body.sender!==s.deviceId,'own_packet','这是本机生成的包，不需要接收。');
    return v;
  }
  function approved(v,requested){
    ensure(Array.isArray(requested)&&requested.length<=200,'attachment','必须明确给出接收附件列表，默认不接收。');
    const allowed=new Set(v.items.filter(i=>validAttachment(i.path)).map(i=>i.path));
    ensure(requested.every(x=>allowed.has(x)),'attachment','只能接收此包内列出的附件。');
    return [...new Set(requested)];
  }
  function stash(v,s){
    const d=makeDir(path.join(local,'inbound')),f=path.join(d,'vl-pkg-'+v.body.id+'.json');
    if(fs.existsSync(f)){const old=verifiedBundle(f);ensure(old.packet.digest===v.packet.digest,'checksum','重复包标识对应不同内容，已阻止。');}
    else writeAtomic(f,storedPacket(v),{exclusive:true});
    return f;
  }
  function chooseSlug(want){
    if(goodSlug(want)&&!fs.existsSync(path.join(root,want)))return want;
    let slug;do slug='sync-'+randomUUID().replaceAll('-','').slice(0,18);while(fs.existsSync(path.join(root,slug)));
    return slug;
  }
  function installFile(d,i,slug,localTitleSuffix=''){
    const f=fileFor(d,i.path,{create:true});
    if(i.path==='topic.json'){
      const prev=fs.existsSync(f)?readObj(f):{};
      const incomingTopic=parseBytes(i.bytes);
      const privateSources=Array.isArray(prev.sources)?prev.sources.filter(x=>x?.path||!safeUrl(x?.url||'')):[];
      const topic={...prev,...incomingTopic,sources:[...privateSources,...(incomingTopic.sources||[])],schema:2,slug,learner:typeof prev.learner==='string'?prev.learner:(typeof learner==='function'?learner():learner)};
      delete topic.preparing;delete topic.course;
      if(localTitleSuffix)topic.title=topic.title+localTitleSuffix;
      writeAtomic(f,jsonBytes(topic));
    }else if(i.path.startsWith('data/qa/')){
      // Keep any local non-synchronized fields (if present) rather than silently erasing them.
      const prior=fs.existsSync(f)?readObj(f):{};
      const contents=parseBytes(i.bytes);for(const k of QA_FIELDS)delete prior[k];
      writeAtomic(f,jsonBytes({...prior,...contents}));
    }else writeAtomic(f,i.bytes);
  }
  function newCopy(v,selected,kind,suffix=''){
    // A deterministic copy identity survives interruption after directory publication.
    const seed='sync-copy-'+hash(jsonBytes([v.body.id,kind])).slice(0,20);
    let slug=seed,n=0,dest=path.join(root,slug);
    while(fs.existsSync(dest)){
      try{
        verifyDir(dest);
        const mark=readObj(path.join(dest,'.vl-copy.json'),65536);
        if(mark.package===v.body.id&&mark.digest===v.packet.digest&&mark.kind===kind)return slug;
      }catch{}
      slug=seed+'-'+(++n);dest=path.join(root,slug);
      ensure(n<100,'collision','本地副本标识冲突，未覆盖。');
    }
    const temp=path.join(root,'_sync-copy-'+randomUUID());
    fs.mkdirSync(temp);
    for(const i of v.items){if(!validAttachment(i.path)||selected.includes(i.path))installFile(temp,i,slug,suffix);}
    writeAtomic(path.join(temp,'.vl-copy.json'),jsonBytes({package:v.body.id,digest:v.packet.digest,kind,attachments:selected}),{exclusive:true});
    fs.renameSync(temp,dest);return slug;
  }
  function history(v,d,i,raw){
    const dir=makeDir(path.join(local,'history'));
    const file=path.join(dir,hash(jsonBytes([v.body.id,i.path,hash(raw)]))+'.json');
    if(!fs.existsSync(file))writeAtomic(file,jsonBytes({package:v.body.id,path:i.path,hash:hash(raw),data:raw.toString('base64')}),{exclusive:true});
  }
  function ack(s,v,r){
    const dir=transport(s),a={format:'vibe-ack-1',package:v.body.id,digest:v.packet.digest,sender:v.body.sender,receiver:s.deviceId,at:new Date().toISOString(),result:r.status};
    const receiptId=hash(jsonBytes([v.body.id,s.deviceId])).slice(0,32);
    const file=path.join(dir,'vl-ack-'+receiptId+'.json');
    if(fs.existsSync(file)){
      const old=readObj(file,65536);ensure(old?.package===a.package&&old?.digest===a.digest&&old?.receiver===a.receiver&&old?.sender===a.sender,'checksum','接收回执冲突，未覆盖。');
    }else writeAtomic(file,jsonBytes(a),{exclusive:true});
  }
  function receiveProject({id,mode,attachments=[],confirm}={}){
    ensure(confirm===true&&['merge','copy'].includes(mode),'consent','请明确选择接收方式和附件。');
    return mutate(s=>{
      const v=incoming(s,id);
      const selected=approved(v,attachments);
      const prior=s.applied[id];
      if(prior){ensure(prior.digest===v.packet.digest,'checksum','重复包内容不一致。');ack(s,v,prior);return{...prior,duplicate:true};}
      stash(v,s);
      if(mode==='copy'){
        const slug=newCopy(v,selected,'local');
        const r={digest:v.packet.digest,slug,status:'copied-local',at:new Date().toISOString(),sender:v.body.sender,conflicts:[]};s.applied[id]=r;save(s);ack(s,v,r);return r;
      }
      let slug=Object.keys(s.projects).find(k=>s.projects[k].id===v.body.project);
      let p;
      if(!slug){
        slug=chooseSlug(v.body.slug);p={id:v.body.project,enabled:true,attachments:[],heads:{},pendingNew:true};s.projects[slug]=p;
        // Persist the mapping first: a crash must not allocate another project on retry.
        save(s);
      }else{p=entry(s,slug);ensure(p.enabled,'local_only','这个主题已关闭同步，请先明确重新开启或仅复制为本地主题。');}
      ensure(!busy(slug),'busy','此主题正在学习问答，请结束当前回答后接收。');
      const d=path.join(root,slug);
      if(!fs.existsSync(d)){ensure(p.pendingNew,'local_only','此主题本地已删除或移动，不会自动恢复；请选择另建本地副本。');fs.mkdirSync(d);}
      verifyDir(d);
      const conflicts=[];let applied=0;
      for(const i of v.items){
        if(validAttachment(i.path)&&!selected.includes(i.path))continue;
        const current=dataFor(d,i.path),remote={hash:i.hash,version:i.version,ancestors:i.ancestors};
        let previous=p.heads[i.path];
        if(current===null){
          // Never resurrect a locally deleted item with known history; no deletion propagation.
          if(previous){if(previous.version!==remote.version&&!previous.ancestors.includes(remote.version))conflicts.push(i.path);continue;}
          installFile(d,i,slug);p.heads[i.path]=remote;if(i.path==='topic.json')delete p.pendingNew;applied++;save(s);continue;
        }
        const lv=itemVersion(p,i.path,current);
        if(lv.hash===remote.hash){p.heads[i.path]=forkHeads(lv,remote);save(s);continue;}
        if(lv.version===remote.version){conflicts.push(i.path);continue;}
        if(remote.ancestors.includes(lv.version)){
          const f=fileFor(d,i.path);history(v,d,i,readBytes(f));installFile(d,i,slug);p.heads[i.path]=remote;applied++;save(s);
        }else if(lv.ancestors.includes(remote.version)){save(s);continue;}
        else conflicts.push(i.path);
      }
      const r={digest:v.packet.digest,slug,status:conflicts.length?'conflict':'applied',at:new Date().toISOString(),sender:v.body.sender,conflicts,applied};
      if(conflicts.length)s.conflicts[id]={id,slug,paths:conflicts,attachments:selected,status:'open',at:r.at};
      s.applied[id]=r;save(s);ack(s,v,r);return r;
    });
  }
  function resolveConflict({id,action,confirm}={}){
    ensure(confirm===true&&UUID.test(String(id))&&['copy','archive'].includes(action),'consent','请确认冲突处理方式。');
    return mutate(s=>{
      const c=s.conflicts[id];ensure(c,'conflict','没有此冲突。');
      if(c.status!=='open')return c;
      if(action==='copy'){
        const f=path.join(local,'inbound','vl-pkg-'+id+'.json');const v=verifiedBundle(f);
        const slug=newCopy(v,c.attachments,'conflict','（远端冲突副本）');c.copySlug=slug;
      }
      c.status=action==='copy'?'copied':'archived';save(s);return c;
    });
  }
  const autoResults=new Map(),stable=new Map(),summaryCache=new Map();
  // Cache display metadata only. receiveProject and exportProject independently
  // revalidate complete bytes; cached metadata never authorizes a write.
  function displayPacket(file){
    ensure(regular(file),'missing','同步包不存在。');
    const t=fs.statSync(file),sig=[t.size,t.mtimeMs,t.ctimeMs].join(':');
    const cached=summaryCache.get(file);
    if(cached?.sig===sig)return cached.value;
    const v=verifiedBundle(file),value={body:{id:v.body.id,project:v.body.project,sender:v.body.sender,at:v.body.at},digest:v.packet.digest,title:v.topic.title,count:v.items.length,attachments:v.items.filter(i=>validAttachment(i.path)).map(i=>({path:i.path,size:i.size}))};
    if(summaryCache.size>=MAX_SCAN*2)summaryCache.clear();
    summaryCache.set(file,{sig,value});return value;
  }
  function autoSettings({slug,enabled,peer,attachments=[],confirm}={}){
    const d=proj(slug);
    return mutate(s=>{
      const p=entry(s,slug);ensure(p?.enabled,'local_only','请先允许这个目标同步。');
      ensure(typeof enabled==='boolean','settings','请选择是否自动同步。');
      if(!enabled){delete p.automatic;stable.delete(slug);autoResults.delete(slug);save(s);return{enabled:false};}
      ensure(confirm===true&&UUID.test(String(peer))&&peer!==s.deviceId,'consent','请确认可信对端完整应用设备 ID。');
      transport(s);
      const knownImport=Object.values(s.applied).some(x=>x.slug===slug&&x.sender===peer&&['applied','conflict'].includes(x.status));
      // A receipt proves package/hash matching, not a cryptographically authenticated
      // identity; user explicitly compares full device IDs on trusted devices.
      const st=status();
      const knownReceipt=st.receipts.some(x=>x.slug===slug&&x.receiver===peer&&['applied','conflict'].includes(x.result));
      ensure(knownImport||knownReceipt,'peer','请先在两台设备手工交换并合并一次该目标，再核对并绑定对端 ID。');
      ensure(Array.isArray(attachments)&&attachments.length<=200&&attachments.every(validAttachment),'attachment','自动接收附件路径无效。');
      const available=new Set([...attachmentList(d).map(x=>x.path),...st.inbox.filter(x=>x.knownSlug===slug&&x.sender===peer).flatMap(x=>x.attachments.map(a=>a.path))]);
      ensure(attachments.every(x=>available.has(x)),'attachment','仅能选择已看到的附件名称。');
      p.automatic={peer,attachments:[...new Set(attachments)].sort()};stable.delete(slug);save(s);return{enabled:true,peer};
    });
  }
  function autoTick(){
    const s=state();if(!s||!s.transport)return;
    const active=Object.entries(s.projects).filter(([slug,p])=>p.enabled&&p.automatic&&UUID.test(p.automatic.peer));
    if(!active.length)return;
    // One bounded polling pass. The service schedules this on a background timer;
    // no watchers, model calls or network operations. Two stable scans before sending.
    const st=status();if(st.transportError){for(const [slug] of active)autoResults.set(slug,{state:'error',message:st.transportError,at:new Date().toISOString()});return;}
    for(const [slug,p] of active){
      const mark=(state,message)=>autoResults.set(slug,{state,message,at:new Date().toISOString()});
      try{
        if(busy(slug)){stable.delete(slug);mark('busy','学习任务进行中，等待空闲。');continue;}
        const d=proj(slug);
        const rels=['topic.json',...p.attachments];
        const q=path.join(d,'data','qa');
        if(fs.existsSync(q)){verifyDir(path.join(d,'data'));verifyDir(q);rels.push(...fs.readdirSync(q).filter(n=>n.endsWith('.json')&&QA.test(n.slice(0,-5))).sort().map(n=>'data/qa/'+n));}
        ensure(rels.length<=MAX_ITEMS,'too_large','文件数量超过同步上限。');
        const fingerprint=hash(jsonBytes(rels.map(rel=>{const f=fileFor(d,rel);const x=fs.statSync(f);return[rel,x.size,x.mtimeMs];})));
        const prior=stable.get(slug);stable.set(slug,fingerprint);
        if(prior!==fingerprint){mark('settling','检测到变化，等待稳定后同步。');continue;}
        const e=exportProject({slug,confirm:true});
        let n=0,conflicts=0;
        for(const packet of st.inbox.filter(x=>x.knownSlug===slug&&x.knownEnabled&&x.sender===p.automatic.peer).slice(0,10)){
          const r=receiveProject({id:packet.id,mode:'merge',attachments:packet.attachments.filter(x=>p.automatic.attachments.includes(x.path)).map(x=>x.path),confirm:true});
          n++;if(r.status==='conflict')conflicts++;
        }
        mark(conflicts?'conflict':'ready',conflicts?'有冲突，双方内容已保留。':n?'已接收 '+n+' 个变化包。':e.unchanged?'无新增变化，等待对端。':'本地变化已生成，等待对端接收。');
      }catch(e){mark('error',e instanceof SyncError?e.message:'自动同步暂缓，请检查项目和传输目录。');}
    }
  }
  function status(){
    const s=state();
    const topics=[];
    if(fs.existsSync(root))for(const slug of fs.readdirSync(root).filter(n=>goodSlug(n))){
      const d=path.join(root,slug);
      try{
        verifyDir(d);if(!fs.existsSync(path.join(d,'topic.json')))continue;
        const t=readObj(path.join(d,'topic.json')),p=s&&Object.hasOwn(s.projects,slug)?s.projects[slug]:null,last=p?.lastExport?s.exports[p.lastExport]:null;
        topics.push({slug,title:String(t.title||slug),course:!!t.course,enabled:!!p?.enabled,selected:p?.attachments||[],attachments:p?.enabled?attachmentList(d):[],automatic:p?.automatic||null,autoStatus:autoResults.get(slug)||null,lastExport:last?{id:last.id,at:last.at}:null});
      }catch{continue;}
    }
    let inbox=[],invalid=0,receipts=[],transportError=null,truncated=false;
    if(s?.transport){
      try{
        const dir=transport(s),names=fs.readdirSync(dir),byMtime=(a,b)=>fs.statSync(path.join(dir,a)).mtimeMs-fs.statSync(path.join(dir,b)).mtimeMs;
        const pkg=names.filter(n=>PKG_RE.test(n)).sort(byMtime),acks=names.filter(n=>ACK_RE.test(n)).sort(byMtime);
        truncated=pkg.length>MAX_SCAN||acks.length>MAX_SCAN;
        for(const name of pkg.slice(-MAX_SCAN)){
          try{
            const v=displayPacket(path.join(dir,name));
            const existing=s.applied[v.body.id];
            if(existing&&existing.digest!==v.digest){invalid++;continue;}
            if(v.body.sender===s.deviceId||existing)continue;
            const known=Object.entries(s.projects).find(([k,p])=>p.id===v.body.project);
            inbox.push({id:v.body.id,title:v.title,sender:v.body.sender,at:v.body.at,knownSlug:known?.[0]||null,knownEnabled:!!known?.[1]?.enabled&&fs.existsSync(path.join(root,known[0],'topic.json')),items:v.count,attachments:v.attachments});
          }catch{invalid++;}
        }
        for(const name of acks.slice(-MAX_SCAN)){
          try{const a=readObj(path.join(dir,name),65536),e=s.exports[a?.package];if(a?.format==='vibe-ack-1'&&e&&a.sender===s.deviceId&&UUID.test(a.receiver)&&a.receiver!==s.deviceId&&a.digest===e.digest&&['applied','conflict','copied-local'].includes(a.result)&&typeof a.at==='string'&&Number.isFinite(Date.parse(a.at)))receipts.push({package:a.package,slug:e.slug,receiver:a.receiver,result:a.result,at:a.at});}catch{}
        }
      }catch(e){transportError=e instanceof SyncError?e.message:'无法读取专用传输目录。';}
    }
    return{deviceId:s?.deviceId||null,transport:s?.transport||null,transportError,connection:'unverified',topics,inbox:inbox.sort((a,b)=>a.at.localeCompare(b.at)),invalid,truncated,receipts,conflicts:Object.values(s?.conflicts||{}),imports:Object.values(s?.applied||{}).map(x=>({slug:x.slug,status:x.status,at:x.at,sender:x.sender}))};
  }
  return{configure,projectSettings,exportProject,receiveProject,resolveConflict,autoSettings,autoTick,status};
}
