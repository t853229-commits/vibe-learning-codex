import {recognitionState,appendTranscript,LANGS} from '/_voice.mjs';
// Audio is decoded and recognized within this microphone-denied, same-origin frame.
const $=id=>document.getElementById(id);
const status=t=>$('status').textContent=t;
const Ctor=window.SpeechRecognition||window.webkitSpeechRecognition;
let running=null,initialized=false,token=0,parentOrigin=location.origin;
const lang=$('language'),file=$('file'),start=$('start'),cancel=$('cancel'),draft=$('draft'),apply=$('apply');
function setBusy(b){start.disabled=b;cancel.disabled=!b;file.disabled=b;lang.disabled=b;apply.disabled=b;}
function teardown(r){if(!r)return;clearTimeout(r.timer);try{r.rec?.abort()}catch{}try{r.source?.stop()}catch{}r.track?.stop();r.ctx?.close().catch(()=>{});}
function stop(reason='已停止'){token++;const old=running;running=null;teardown(old);setBusy(false);apply.disabled=!draft.value.trim();status(reason);}
async function transcribe(){
 if(running||!initialized)return;
 const selected=file.files?.[0];if(!selected){status('请选择音频文件');return;}
 if(selected.size>16*1024*1024){status('文件超过16 MiB，请先截取短片段。');return;}
 const language=lang.value;if(!LANGS.includes(language)||await recognitionState(Ctor,language)!=='available'){status('该语言的本地识别包尚不可用，请在主面板安装。');return;}
 // Never call getUserMedia. The frame denies microphone access with Permissions-Policy.
 const r={};const my=++token;running=r;draft.value='';setBusy(true);status('正在本机解码音频…');
 try{
   if(typeof AudioContext!=='function')throw new Error('当前浏览器不能本地解码');
   r.ctx=new AudioContext();
   const buffer=await r.ctx.decodeAudioData(await selected.arrayBuffer());
   if(my!==token)return;
   if(!Number.isFinite(buffer.duration)||buffer.duration<.1||buffer.duration>60)throw new Error('请使用 0.1–60 秒的音频');
   const rec=new Ctor();r.rec=rec;if(!('processLocally' in rec))throw new Error('不支持本地识别');
   rec.processLocally=true;if(rec.processLocally!==true)throw new Error('无法强制本地识别');
   rec.lang=language;rec.continuous=true;rec.interimResults=false;
   r.source=r.ctx.createBufferSource();r.source.buffer=buffer;
   const target=r.ctx.createMediaStreamDestination();r.source.connect(target);r.track=target.stream.getAudioTracks()[0];await r.ctx.resume();if(my!==token)return;
   let started=false;
   rec.onstart=()=>{if(my!==token||started)return;started=true;status('本机转写中，不会打开麦克风、不上传');r.source.start(r.ctx.currentTime+.2);};
   rec.onresult=e=>{if(my!==token)return;for(let i=e.resultIndex;i<e.results.length;i++){const x=e.results[i];if(x.isFinal)draft.value=appendTranscript(draft.value,x[0]?.transcript);}};
   rec.onend=()=>{if(my!==token)return;stop(draft.value.trim()?'已完成，可编辑后带入学习草稿。':'未识别到文字，请换一段录音。');};
   rec.onerror=e=>{if(my===token)stop('本地识别失败：'+String(e.error||'未知错误')+'。没有使用在线识别。');};
   r.source.onended=()=>{if(my!==token)return;clearTimeout(r.timer);r.timer=setTimeout(()=>{if(my===token){try{rec.stop()}catch{stop('录音处理已完成')}}},1500);};
   r.timer=setTimeout(()=>{if(my===token)stop('本地转写超时。');},Math.min(70000,buffer.duration*1000+12000));
   rec.start(r.track);
 }catch(e){if(my===token)stop('无法本地转写：'+String(e.message||'音频格式不支持'));}
}
start.addEventListener('click',transcribe);
cancel.addEventListener('click',()=>stop());
draft.addEventListener('input',()=>{if(!running)apply.disabled=!draft.value.trim()});
apply.addEventListener('click',()=>{if(!running&&initialized&&draft.value.trim().length<=16000&&draft.value.trim()){parent.postMessage({kind:'vibe-voice-draft',text:draft.value},parentOrigin);status('已带入主学习草稿，可继续编辑。');}});
window.addEventListener('message',event=>{if(event.origin!==parentOrigin||event.source!==parent||event.data?.kind!=='vibe-voice-init'||!LANGS.includes(event.data.lang)||running)return;lang.value=event.data.lang;initialized=true;setBusy(false);apply.disabled=!draft.value.trim();});
window.addEventListener('pagehide',()=>stop());
setBusy(true);apply.disabled=true;
