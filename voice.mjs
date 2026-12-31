// Local-only voice controls shared by the home and all learning topics.
export const LANGS = Object.freeze(['zh-CN','en-US','en-GB']);
export function localVoices(speech, lang) {
  const all = typeof speech?.getVoices === 'function' ? speech.getVoices() : [];
  const prefix = lang.split('-')[0].toLowerCase();
  return all.filter(v => v.localService === true && String(v.lang).toLowerCase().split('-')[0] === prefix);
}
export async function recognitionState(Ctor, lang) {
  if (!LANGS.includes(lang) || typeof Ctor?.available !== 'function') return 'unavailable';
  try {
    const result = await Ctor.available({langs:[lang],processLocally:true});
    return ['available','downloadable','downloading','unavailable'].includes(result) ? result : 'unavailable';
  } catch { return 'unavailable'; }
}
export async function installLocalPack(Ctor, lang) {
  if (await recognitionState(Ctor,lang) !== 'downloadable' || typeof Ctor.install !== 'function') return false;
  try { return (await Ctor.install({langs:[lang],processLocally:true})) === true; } catch { return false; }
}
export async function startLocalRecognition(Ctor, lang, handlers={}) {
  if (await recognitionState(Ctor,lang) !== 'available') throw new Error('本地识别不可用');
  const rec = new Ctor();
  // A property supplied by an old API or a hosted-only implementation is not enough.
  if (!('processLocally' in rec)) throw new Error('浏览器未提供本地识别控制');
  rec.processLocally=true;
  if(rec.processLocally!==true) throw new Error('无法强制本地识别');
  rec.lang=lang;rec.interimResults=true;rec.continuous=true;
  rec.onresult=event=>{
    let final='',interim='';
    for(let i=event.resultIndex;i<event.results.length;i++){
      const r=event.results[i]; const text=String(r[0]?.transcript||'');
      if(r.isFinal)final+=text;else interim+=text;
    }
    handlers.onResult?.(final,interim);
  };
  rec.onerror=e=>handlers.onError?.(String(e.error||'recognition error'));
  rec.onend=()=>handlers.onEnd?.();
  handlers.onStart?.(rec);
  rec.start();
  return rec;
}
export function appendTranscript(old, text) {
  const a=String(old||''), b=String(text||'').trim();
  if(!b)return a;
  return a+(a && !/\s$/.test(a) && !/[\u3400-\u9fff]$/.test(a) && !/^[\u3400-\u9fff]/.test(b)?' ':'')+b;
}
export function splitSpeech(text,max=240) {
  const clean=String(text||'').replace(/\s+/g,' ').trim();
  const chars=Array.from(clean), out=[];
  while(chars.length){
    let len=Math.min(max,chars.length);
    if(chars.length>max){
      for(let n=len-1;n>=Math.ceil(max/2);n--){
        if(/[。！？.!?；;，,\s]/.test(chars[n])){len=n+1;break;}
      }
    }
    out.push(chars.splice(0,len).join(''));
  }
  return out.filter(Boolean);
}
export function voicePlayer(synth, Utterance, onState=()=>{}) {
  let token=0,last=null;
  function stop(){token++;synth?.cancel();onState('stopped');}
  function play(text,voice,rate=1){
    if(!synth||typeof Utterance!=='function'||voice?.localService!==true) throw new Error('未选择本地语音');
    const chunks=splitSpeech(String(text).slice(0,16000));if(!chunks.length)throw new Error('没有可朗读的文字');
    stop();const my=token;last={text,voice,rate};let i=0;
    const next=()=>{if(my!==token)return;if(i>=chunks.length){onState('done');return;}
      const u=new Utterance(chunks[i++]);u.voice=voice;u.lang=voice.lang;u.rate=Math.max(.5,Math.min(2,Number(rate)||1));
      u.onend=next;u.onerror=e=>{if(my===token)onState('error',String(e.error||''));};synth.speak(u);};
    onState('playing');next();
  }
  return {play,stop,replay(){if(last)play(last.text,last.voice,last.rate);},pause(){synth?.pause();onState('paused');},resume(){synth?.resume();onState('playing');}};
}
export function nativeVoicePlayer(win,audio,onState=()=>{}){
  let token=0,abort=null,url=null,last=null,paused=false;
  function cleanup(){if(url){win.URL.revokeObjectURL(url);url=null;}audio.removeAttribute('src');audio.load();}
  function stop(){token++;abort?.abort();abort=null;audio.pause();cleanup();audio.hidden=true;paused=false;onState('stopped');}
  async function play(text,voice,rate=1){
    if(voice?.native!==true||voice.localService!==true)throw new Error('未选择本地系统语音');
    const chunks=splitSpeech(String(text).slice(0,16000));if(!chunks.length)throw new Error('没有可朗读的文字');
    stop();const my=token;last={text,voice,rate};let i=0;audio.hidden=false;
    const next=async()=>{if(my!==token)return;if(i>=chunks.length){onState('done');cleanup();audio.hidden=true;return;}
      abort=new AbortController();onState('loading');
      try {
        const res=await win.fetch('/api/voice/speak',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:chunks[i++],voice:voice.name,rate:Number(rate)}),signal:abort.signal});
        if(!res.ok)throw new Error('系统朗读不可用');
        const blob=await res.blob();if(my!==token)return;
        if(url)win.URL.revokeObjectURL(url);url=win.URL.createObjectURL(blob);audio.src=url;audio.onended=next;
        if(paused){onState('paused');return;}
        try{await audio.play();onState('playing');}catch{onState('ready');}
      }catch(e){if(my===token)onState('error',e.message);}
    };
    await next();
  }
  return {play,stop,active:()=>!audio.hidden,replay(){if(last)play(last.text,last.voice,last.rate);},pause(){paused=true;audio.pause();onState('paused');},resume(){paused=false;if(audio.src)audio.play().then(()=>onState('playing')).catch(()=>onState('ready'));}};
}

function element(tag,text,attrs={}){const e=document.createElement(tag);if(text)e.textContent=text;for(const[k,v]of Object.entries(attrs))e.setAttribute(k,v);return e;}
export function mountVoice(root, win=window) {
  if(!root||root.dataset.mounted)return;root.dataset.mounted='true';
  const selector=root.dataset.input, anchor=document.querySelector(selector);
  const Ctor=win.SpeechRecognition||win.webkitSpeechRecognition;
  const synth=win.speechSynthesis;let recording=null,starting=false,interval=null,captured='',selected='',selectionAtClick='',activeInput=anchor;
  let destroyed=false,checkSeq=0;
  const language=element('select','',{'aria-label':'语音语言'});
  for(const [v,t]of [['zh-CN','普通话'],['en-US','英语（美式）'],['en-GB','英语（英式）']]){
    const o=element('option',t,{value:v});language.append(o);
  }
  const voices=element('select','',{'aria-label':'本地朗读声音'});
  const rate=element('select','',{'aria-label':'朗读语速'});
  const prefs=(()=>{try{const v=JSON.parse(win.localStorage.getItem('vibe-local-voice-preferences')||'{}');return v&&typeof v==='object'&&!Array.isArray(v)?v:{}}catch{return {}}})();
  function savePrefs(){try{win.localStorage.setItem('vibe-local-voice-preferences',JSON.stringify(prefs))}catch{}};
  if(LANGS.includes(prefs.language))language.value=prefs.language;
  for(const n of [.75,1,1.25,1.5])rate.append(element('option',n+'×',{value:n}));rate.value=['0.75','1','1.25','1.5'].includes(String(prefs.rate))?String(prefs.rate):'1';rate.addEventListener('change',()=>{prefs.rate=rate.value;savePrefs()});
  const msg=element('span','',{role:'status','aria-live':'polite',class:'vl-voice-status'});
  const say=t=>msg.textContent=t;
  const button=(label,fn)=>{const b=element('button',label,{type:'button'});b.addEventListener('click',fn);return b;};
  const onState=state=>{const status={loading:'正在本机生成朗读音频',playing:'正在本地朗读',paused:'朗读已暂停',stopped:'朗读已停止',done:'朗读完成',error:'本地朗读出错',ready:'本地语音已生成，请点击播放器的播放按钮'}[state];if(status)say(status);};
  const player=voicePlayer(synth,win.SpeechSynthesisUtterance,onState);
  const audio=element('audio','',{controls:'',hidden:'','aria-label':'本地语音播放'});audio.style.maxWidth='100%';
  const nativePlayer=nativeVoicePlayer(win,audio,onState);let nativeVoices=[],lastBackend=null,voiceList=[],chosenVoice=typeof prefs.voices?.[language.value]==='string'?prefs.voices[language.value]:null;
  const stopAll=()=>{player.stop();nativePlayer.stop();};
  const currentPlayer=()=>lastBackend==='native'?nativePlayer:player;
  win.fetch('/api/voice/voices').then(r=>r.ok?r.json():{}).then(v=>{nativeVoices=Array.isArray(v.voices)?v.voices.filter(x=>x.native===true&&x.localService===true):[];repopulate();}).catch(()=>{});
  const mic=button('🎙 语音输入',async()=>{
    if(recording||starting)return;starting=true;mic.disabled=true;
    let target=activeInput?.isConnected?activeInput:anchor;
    if(!target||target.disabled){starting=false;say('当前输入框不可用');await refresh();return;}
    captured='';const recordLang=language.value;
    try{
      await startLocalRecognition(Ctor,recordLang,{
        onStart(rec){if(destroyed||root.closest('details')?.open===false||language.value!==recordLang)throw new Error('语音输入已取消');recording=rec;stopMic.disabled=false;say('正在本机识别（不会自动发送）');interval=setTimeout(()=>rec.stop(),60000);},
        onResult(final,interim){if(!recording)return;if(final){captured=appendTranscript(captured,final);target.value=appendTranscript(target.value,final);target.dispatchEvent(new Event('input',{bubbles:true}));}say(interim?'识别中：'+interim:'识别中（已写入草稿）');},
        onError(error){say('本地识别未完成：'+error+'；可继续键盘输入。');},
        onEnd(){recording=null;clearTimeout(interval);starting=false;stopMic.disabled=true;refresh(false);if(captured)say('已转写到草稿，可编辑后发送。');}
      });
    }catch(e){recording=null;starting=false;clearTimeout(interval);stopMic.disabled=true;say(e.message+'，可继续键盘输入。');await refresh(false);}
  });
  const stopMic=button('停止录音',()=>{if(recording)recording.stop();});stopMic.disabled=true;
  const pack=button('下载本地语音包',async()=>{pack.disabled=true;say('正在下载语言包（不会发送录音）…');const ok=await installLocalPack(Ctor,language.value);say(ok?'本地语音包已安装':'语言包不可用，请使用键盘输入');await refresh(false);});
  function repopulate(){voices.replaceChildren();const prefix=language.value.split('-')[0].toLowerCase();const matching=nativeVoices.filter(v=>v.lang.split('-')[0].toLowerCase()===prefix);const exactFirst=(a,b)=>Number(b.lang===language.value)-Number(a.lang===language.value);const list=[...matching.filter(v=>v.engine==='kokoro').sort(exactFirst),...localVoices(synth,language.value).sort(exactFirst),...matching.filter(v=>v.engine!=='kokoro').sort(exactFirst)];voiceList=list;list.forEach((v,i)=>voices.append(element('option',v.name+(v.engine==='kokoro'?'（神经语音·本地）':v.native?'（Windows 本地）':''),{value:String(i)})));if(!list.length)voices.append(element('option','没有本地声音',{value:''}));else {const idx=list.findIndex(v=>v.name===chosenVoice);voices.value=String(idx>=0?idx:0);}voices.disabled=!list.length;return list;}
  voices.addEventListener('change',()=>{chosenVoice=voiceList[Number(voices.value)]?.name||null;if(!prefs.voices||typeof prefs.voices!=='object')prefs.voices={};prefs.voices[language.value]=chosenVoice;savePrefs();});
  function speak(text){try{if(!text?.trim())throw new Error('请先选中文字或填写输入框');const voice=voiceList[Number(voices.value)];if(!voice)throw new Error('没有本地朗读声音');stopAll();lastBackend=voice.native?'native':'browser';currentPlayer().play(text,voice,rate.value);}catch(e){say(e.message);}}
  const read=button('🔊 朗读选中文字',()=>speak(selectionAtClick||selected||win.getSelection()?.toString()||''));
  read.addEventListener('pointerdown',()=>{selectionAtClick=win.getSelection()?.toString()||selected;});
  const preview=button('试听音色',()=>speak(language.value.startsWith('zh')?'我们来学一个概念。栈是一种后进先出的数据结构。':'Let us learn a new concept. A stack is a last in, first out data structure.'));
  const readDraft=button('朗读草稿',()=>speak((activeInput?.isConnected?activeInput:anchor)?.value||''));
  const latest=button('朗读最近回答',()=>{const ans=Array.from(document.querySelectorAll('article.qa .a')).filter(e=>e.id!=='pending').at(-1);if(ans){const clone=ans.cloneNode(true);clone.querySelectorAll('button,script,style,input,textarea').forEach(e=>e.remove());speak(clone.textContent);}else say('还没有可朗读的回答');});
  const pause=button('暂停',()=>currentPlayer().pause()),resume=button('继续',()=>currentPlayer().resume()),stop=button('停止',stopAll),replay=button('重播',()=>currentPlayer().replay());
  async function refresh(announce=true){const seq=++checkSeq,lang=language.value;repopulate();const state=await recognitionState(Ctor,lang);if(destroyed||seq!==checkSeq)return;mic.disabled=starting||!!recording||state!=='available';pack.hidden=state!=='downloadable'||typeof Ctor?.install!=='function';pack.disabled=starting||!!recording; if(announce)say(state==='available'?'本机识别可用，点击麦克风开始':state==='downloadable'?'需下载安装本地语音包':state==='downloading'?'正在下载本地语音包，请稍后刷新':'本机识别不可用；不会自动使用在线服务。');}
  language.addEventListener('change',()=>{prefs.language=language.value;chosenVoice=typeof prefs.voices?.[language.value]==='string'?prefs.voices[language.value]:null;savePrefs();if(recording)recording.abort();stopAll();refresh();});
  synth?.addEventListener?.('voiceschanged',repopulate);
  document.addEventListener('selectionchange',()=>{const t=win.getSelection()?.toString();if(t?.trim())selected=t.slice(0,16000);});
  document.addEventListener('focusin',e=>{if(e.target.matches?.(selector+', .card-input'))activeInput=e.target;});
  win.addEventListener('pagehide',()=>{destroyed=true;clearTimeout(interval);recording?.abort();stopAll();});
  const row=element('div','',{class:'vl-voice-row'}),row2=element('div','',{class:'vl-voice-row'});
  row.append(language,mic,stopMic,pack);row2.append(voices,rate,preview,read,readDraft);if(root.dataset.input==='#ask-input')row2.append(latest);row2.append(pause,resume,stop,replay);
  let fileFrame=null;
  const filePanel=element('div','',{class:'vl-voice-file'});
  const fileToggle=button('🎧 转写音频文件',()=>{
    if(fileFrame){fileFrame.remove();fileFrame=null;fileToggle.textContent='🎧 转写音频文件';return;}
    fileFrame=element('iframe','',{src:'/_voice-file',title:'本地音频转写',allow:"microphone 'none'; camera 'none'",height:'320'});
    fileFrame.style.width='100%';fileFrame.style.border='1px solid var(--rule,#d7dde4)';fileFrame.style.borderRadius='6px';
    fileFrame.addEventListener('load',()=>fileFrame?.contentWindow?.postMessage({kind:'vibe-voice-init',lang:language.value},win.location.origin));
    filePanel.append(fileFrame);fileToggle.textContent='关闭音频转写';
  });
  win.addEventListener('message',event=>{
    if(!fileFrame||event.source!==fileFrame.contentWindow||event.origin!==win.location.origin||event.data?.kind!=='vibe-voice-draft'||typeof event.data.text!=='string'||event.data.text.length>16000)return;
    const target=activeInput?.isConnected?activeInput:anchor;if(!target||target.disabled)return;
    target.value=appendTranscript(target.value,event.data.text);target.dispatchEvent(new Event('input',{bubbles:true}));say('音频文字已带入学习草稿，编辑后发送。');
  });
  root.closest('details')?.addEventListener('toggle',()=>{if(root.closest('details')?.open===false){recording?.abort();if(fileFrame){fileFrame.remove();fileFrame=null;fileToggle.textContent='🎧 转写音频文件';}}});
  document.addEventListener('visibilitychange',()=>{if(document.hidden){recording?.abort();if(fileFrame){fileFrame.remove();fileFrame=null;fileToggle.textContent='🎧 转写音频文件';}}});
  row.append(fileToggle);root.append(row,row2,audio,filePanel,msg);refresh();
}
if(typeof document!=='undefined'){
  for(const root of document.querySelectorAll('[data-vibe-voice]')) mountVoice(root);
}
