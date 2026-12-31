import {spawn} from 'node:child_process';
import path from 'node:path';

const PS=String.raw`
$ErrorActionPreference='Stop'
$inputJson=[Console]::In.ReadToEnd()|ConvertFrom-Json
Add-Type -AssemblyName System.Speech
$sp=New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
  $available=@($sp.GetInstalledVoices()|Where-Object {$_.Enabled -and $_.VoiceInfo.Culture.TwoLetterISOLanguageName -in @('zh','en')})
  if($inputJson.kind -eq 'voices'){
    $list=@($available|ForEach-Object {@{name64=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($_.VoiceInfo.Name));lang=$_.VoiceInfo.Culture.Name}})
    [Console]::Out.Write((ConvertTo-Json -InputObject $list -Compress))
  } elseif($inputJson.kind -eq 'speak') {
    $name=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($inputJson.voice64))
    $text=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($inputJson.text64))
    if($text.Length -lt 1 -or $text.Length -gt 1000){throw 'Invalid text length'}
    if(!($available|Where-Object {$_.VoiceInfo.Name -ceq $name})){throw 'Voice is not installed'}
    $sp.SelectVoice($name)
    $sp.Rate=[Math]::Max(-6,[Math]::Min(6,[int]$inputJson.rate))
    $stream=New-Object IO.MemoryStream
    try{$sp.SetOutputToWaveStream($stream);$sp.Speak($text);$sp.SetOutputToNull();[Console]::Out.Write([Convert]::ToBase64String($stream.ToArray()))}finally{$stream.Dispose()}
  }else{throw 'Invalid operation'}
} finally {$sp.Dispose()}
`;
const b64=s=>Buffer.from(s,'utf8').toString('base64');
let active=0,cache=null,loading=null;
export function validateSpeak(body){
 if(!body||typeof body.text!=='string'||!body.text.trim()||body.text.length>1000||typeof body.voice!=='string'||!body.voice.trim()||body.voice.length>150||/[\x00-\x1f]/.test(body.voice)||!Number.isFinite(body.rate)||body.rate<.5||body.rate>2)throw new Error('invalid_voice_request');
 return {text:body.text,voice:body.voice,rate:body.rate};
}
function nativeRequest(payload,{timeout=20000,limit=8*1024*1024}={}){
 if(process.platform!=='win32')return Promise.reject(new Error('windows_voice_unavailable'));
 if(active>=1)return Promise.reject(new Error('voice_busy'));
 active++;
 return new Promise((resolve,reject)=>{
  let child,done=false,total=0,chunks=[],timer;
  function finish(err,value){if(done)return;done=true;clearTimeout(timer);active--;err?reject(err):resolve(value);}
  try{
   const executable=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
   child=spawn(executable,['-NoProfile','-NonInteractive','-Command',PS],{windowsHide:true,stdio:['pipe','pipe','ignore']});
   timer=setTimeout(()=>{child.kill();finish(new Error('voice_timeout'));},timeout);
   child.on('error',()=>finish(new Error('voice_unavailable')));
   child.stdout.on('data',c=>{if(done)return;total+=c.length;if(total>limit){child.kill();finish(new Error('voice_output_too_large'));return;}chunks.push(c);});
   child.on('close',code=>{if(code!==0)finish(new Error('voice_unavailable'));else finish(null,Buffer.concat(chunks).toString('ascii'));});
   child.stdin.on('error',()=>{});child.stdin.end(JSON.stringify(payload));
  } catch{finish(new Error('voice_unavailable'));}
 });
}
export async function windowsVoices(){
 if(process.platform!=='win32')return [];
 if(cache)return cache;
 if(!loading)loading=(async()=>{
  const raw=await nativeRequest({kind:'voices'},{limit:65536});
  const v=JSON.parse(raw);
  if(!Array.isArray(v))throw new Error('voice_invalid_list');
  cache=v.map(x=>({name:Buffer.from(x.name64,'base64').toString('utf8'),lang:x.lang,localService:true,native:true})).filter(x=>/^(zh|en)(-|$)/i.test(x.lang)&&x.name.length<150);
  return cache;
 })().finally(()=>{loading=null;});
 return loading;
}
export async function windowsSpeak(body){
 const req=validateSpeak(body),voices=await windowsVoices();
 if(!voices.some(v=>v.name===req.voice))throw new Error('voice_not_installed');
 const raw=await nativeRequest({kind:'speak',text64:b64(req.text),voice64:b64(req.voice),rate:Math.round((req.rate-1)*6)});
 const wav=Buffer.from(raw,'base64');
 if(wav.length<44||wav.toString('ascii',0,4)!=='RIFF'||wav.toString('ascii',8,12)!=='WAVE')throw new Error('voice_invalid_audio');
 return wav;
}
