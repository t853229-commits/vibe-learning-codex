import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {validateSpeak} from './voice-native.mjs';
const HERE=path.dirname(fileURLToPath(import.meta.url));
const modelDir='kokoro-multi-lang-v1_1';
// Curated choices from the upstream model's numbered speaker list, not voice clones.
const entries=[
 [0,'en-US','Maple · 美式女声'],[1,'en-US','Sol · 美式女声'],[2,'en-GB','Vale · 英式女声'],
 [3,'zh-CN','普通话女声 001'],[8,'zh-CN','普通话女声 006'],[16,'zh-CN','普通话女声 023'],
 [30,'zh-CN','普通话女声 047'],[48,'zh-CN','普通话女声 084'],
 [58,'zh-CN','普通话男声 009'],[63,'zh-CN','普通话男声 014'],[84,'zh-CN','普通话男声 058'],[96,'zh-CN','普通话男声 089']
];
export const kokoroCatalog=Object.freeze(entries.map(([id,lang,label])=>Object.freeze({name:'Kokoro · '+label,lang,localService:true,native:true,engine:'kokoro',id})));
const expectedFiles=['model.onnx','voices.bin','tokens.txt','lexicon-us-en.txt','lexicon-zh.txt'];
export function kokoroRuntime(root=process.env.VIBE_LEARNING_KOKORO_HOME||path.join(HERE,'..','vibe-learning-kokoro-runtime')){
 try{
  const real=fs.realpathSync(path.resolve(root));
  const model=path.join(real,modelDir);
  if(!fs.statSync(real).isDirectory()||!expectedFiles.every(f=>fs.statSync(path.join(model,f)).isFile())||!fs.statSync(path.join(model,'espeak-ng-data')).isDirectory())return null;
  const pkg=JSON.parse(fs.readFileSync(path.join(real,'node_modules','sherpa-onnx-node','package.json'),'utf8'));
  if(pkg.name!=='sherpa-onnx-node'||pkg.version!=='2.0.4')return null;
  return {root:real,model};
 }catch{return null;}
}
export function kokoroVoices(){return kokoroRuntime()?kokoroCatalog:[];}
export function isKokoroVoice(name){return typeof name==='string'&&name.startsWith('Kokoro ');}
export function validateKokoro(body){
 const request=validateSpeak(body);
 const voice=kokoroCatalog.find(v=>v.name===request.voice);
 if(!voice||request.text.length>500)throw new Error('invalid_kokoro_request');
 return {...request,id:voice.id};
}
let busy=false;
export async function kokoroSpeak(body,{signal}={}){
 const req=validateKokoro(body),runtime=kokoroRuntime();if(!runtime)throw new Error('kokoro_not_installed');
 if(signal?.aborted)throw new Error('voice_cancelled');if(busy)throw new Error('voice_busy');busy=true;
 return new Promise((resolve,reject)=>{
  let child,timer,done=false,total=0,chunks=[];
  function finish(err,value){if(done)return;done=true;clearTimeout(timer);signal?.removeEventListener('abort',cancel);busy=false;err?reject(err):resolve(value);}
  const cancel=()=>{child?.kill();finish(new Error('voice_cancelled'));};
  signal?.addEventListener('abort',cancel,{once:true});
  try {
   // Pass only the local runtime path in argv. User text is sent through stdin, never to the shell or process list.
   const env={};for(const k of ['SystemRoot','WINDIR','PATH','TEMP','TMP','USERPROFILE','LOCALAPPDATA'])if(process.env[k])env[k]=process.env[k];
   child=spawn(process.execPath,[path.join(HERE,'voice-kokoro-worker.mjs'),runtime.root],{cwd:runtime.root,env,stdio:['pipe','pipe','ignore'],windowsHide:true});
   timer=setTimeout(()=>{child.kill();finish(new Error('kokoro_timeout'));},45000);
   child.on('error',()=>finish(new Error('kokoro_unavailable')));
   child.stdout.on('data',c=>{if(done)return;total+=c.length;if(total>16*1024*1024){child.kill();finish(new Error('voice_output_too_large'));return;}chunks.push(c);});
   child.on('close',code=>{const wav=Buffer.concat(chunks);if(code!==0||wav.length<44||wav.toString('ascii',0,4)!=='RIFF'||wav.toString('ascii',8,12)!=='WAVE')finish(new Error('kokoro_generation_failed'));else finish(null,wav);});
   child.stdin.on('error',()=>{});child.stdin.end(JSON.stringify({text:req.text,sid:req.id,speed:req.rate}));
  }catch{finish(new Error('kokoro_unavailable'));}
 });
}
