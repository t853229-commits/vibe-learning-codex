import fs from 'node:fs';
import readline from 'node:readline';
import {disabledFeatures} from '../../app-server-home.mjs';
const scenario=process.argv[2],marker=process.argv[3];
let active=false;
function emit(o){console.log(JSON.stringify({jsonrpc:'2.0',...o}));}
const reply=(id,result)=>emit({id,result});
const note=(method,params)=>emit({method,params});
const ctx={threadId:'thread',turnId:'turn'};
const text1=JSON.stringify({t:'text',md:'先进先出'});
const text2=JSON.stringify({t:'view',kind:'draw',title:'队列',alt:'队列',svg:'<svg viewBox="0 0 720 200"><rect width="40" height="40"/></svg>'});
const agent=(id,phase,text='')=>({type:'agentMessage',id,phase,text});
function item(method,i){note(method,{...ctx,item:i});}
function delta(id,d){note('item/agentMessage/delta',{...ctx,itemId:id,delta:d});}
const lr=readline.createInterface({input:process.stdin});
lr.on('line',line=>{
 const req=JSON.parse(line),id=req.id,p=req.params||{};
 if(req.method==='initialize')reply(id,{codexHome:process.env.CODEX_HOME});
 else if(req.method==='initialized'){}
 else if(req.method==='config/read'){
   const features=Object.fromEntries(disabledFeatures.map(x=>[x,false]));
   features.skip_host_skill_discovery=true;
   if(scenario==='unsafe-config')features.shell_tool=true;
   reply(id,{config:{approval_policy:'never',sandbox_mode:'read-only',model_provider:'openai',forced_login_method:'chatgpt',cli_auth_credentials_store:'keyring',web_search:'disabled',project_doc_max_bytes:0,agents:{enabled:false},features,mcp_servers:scenario==='unsafe-mcp'?{bad:{}}:{},hooks:null,plugins:{},notify:null,instructions:null,developer_instructions:null,model_instructions_file:null,openai_base_url:null,chatgpt_base_url:'https://chatgpt.com/backend-api/',model_providers:{}}});
 }else if(req.method==='account/read'){
   reply(id,{account:scenario==='unauthenticated'?null:{type:'chatgpt'},requiresOpenaiAuth:true});
 }else if(req.method==='thread/start'){
   if(p.ephemeral!==true||p.sandbox!=='read-only'||p.approvalPolicy!=='never')process.exit(2);
   reply(id,{thread:{id:'thread'},cwd:p.cwd,model:'mock-model',modelProvider:'openai',approvalPolicy:'never',sandbox:{type:scenario==='unsafe-thread'?'workspaceWrite':'readOnly',networkAccess:false},instructionSources:[]});
 }else if(req.method==='turn/start'){
   if(p.sandboxPolicy?.type!=='readOnly'||p.sandboxPolicy.networkAccess!==false||p.approvalPolicy!=='never')process.exit(2);
   active=true;fs.writeFileSync(marker,'turn submitted');
   reply(id,{turn:{id:'turn',items:[],status:'inProgress'}});
   note('turn/started',{threadId:'thread',turn:{id:'turn',status:'inProgress',items:[]}});
   if(scenario==='forbidden-tool'){item('item/started',{id:'x',type:'commandExecution'});return;}
   if(scenario==='server-request'){emit({id:999,method:'item/commandExecution/requestApproval',params:ctx});return;}
   if(scenario==='failed'){note('turn/completed',{threadId:'thread',turn:{id:'turn',status:'failed',error:{message:'429 rate limit'},items:[]}});return;}
   if(scenario==='early-exit'){process.exit(1);}
   item('item/started',agent('comment','commentary'));
   delta('comment','I am thinking, not answer.');
   item('item/completed',agent('comment','commentary','I am thinking, not answer.'));
   item('item/started',agent('a','partial_answer'));
   delta('a',text1.slice(0,5));
   setTimeout(()=>{if(!active)return;delta('a',text1.slice(5));item('item/completed',agent('a','partial_answer',text1));},40);
   if(scenario==='cancel')return;
   setTimeout(()=>{
     if(!active)return;
     item('item/started',agent('b','final_answer'));
     const text=scenario==='duplicate'?text1+'\n'+text2:text2;
     delta('b',text.slice(0,20));
     setTimeout(()=>{
       if(!active)return;
       delta('b',text.slice(20));
       item('item/completed',agent('b','final_answer',text));
       setTimeout(()=>{if(active)note('turn/completed',{threadId:'thread',turn:{id:'turn',status:'completed',items:[agent('a','partial_answer',text1),agent('b','final_answer',text)]}});},70);
     },40);
   },85);
 }else if(req.method==='turn/interrupt'){
   active=false;if(fs.existsSync(marker))fs.appendFileSync(marker,';interrupted');reply(id,{});
 }else if(req.id===999){}
});
lr.on('close',()=>process.exit(0));
