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
export function mountVoice(root,win=window) {
  if(!root||root.dataset.mounted)return;root.dataset.mounted='true';
  const selector=root.dataset.input,anchor=document.querySelector(selector);
  const Ctor=win.SpeechRecognition||win.webkitSpeechRecognition,synth=win.speechSynthesis;
  let recording=null,starting=false,interval=null,captured='',selected='',activeInput=anchor,destroyed=false,checkSeq=0,localState='checking',toastTimer=null;
  const prefs=(()=>{try{const v=JSON.parse(win.localStorage.getItem('vibe-local-voice-preferences')||'{}');return v&&typeof v==='object'&&!Array.isArray(v)?v:{}}catch{return {}}})();
  function savePrefs(){try{win.localStorage.setItem('vibe-local-voice-preferences',JSON.stringify(prefs))}catch{}}
  const svg=(name)=>'<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+({
    mic:'<rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
    square:'<rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" stroke="none"/>',
    settings:'<path d="M5 6h14M5 12h14M5 18h14"/><circle cx="9" cy="6" r="2" fill="var(--sheet,#fff)"/><circle cx="15" cy="12" r="2" fill="var(--sheet,#fff)"/><circle cx="11" cy="18" r="2" fill="var(--sheet,#fff)"/>',
    speaker:'<path d="M3 9v6h4l5 4V5L7 9H3zM16 8a6 6 0 0 1 0 8M19 5a10 10 0 0 1 0 14"/>',
    play:'<path d="m9 5 12 7-12 7z" fill="currentColor" stroke="none"/>',
    pause:'<path d="M9 5v14M15 5v14" stroke-width="3"/>',
    replay:'<path d="M3 11a9 9 0 1 1 2 6M3 5v6h6"/>',
    file:'<path d="M6 3h8l4 4v14H6zM14 3v5h4M9 15h6M12 12v6"/>',
    close:'<path d="m6 6 12 12M6 18 18 6"/>'
  }[name]||'')+'</svg>';
  function btn(label,fn,action,icon,cls=''){
    const b=element('button',icon?'':label,{type:'button','aria-label':label,title:label,'data-vl-action':action||''});
    if(icon)b.innerHTML=svg(icon);
    if(cls)b.className=cls;
    b.addEventListener('click',fn);return b;
  }
  const language=element('select','',{'aria-label':'语音语言'});
  for(const [v,t]of [['zh-CN','普通话'],['en-US','英语 · 美式'],['en-GB','英语 · 英式']])language.append(element('option',t,{value:v}));
  if(LANGS.includes(prefs.language))language.value=prefs.language;
  const voices=element('select','',{'aria-label':'本地朗读声音'});
  const rate=element('select','',{'aria-label':'朗读语速'});
  for(const n of [.75,1,1.25,1.5])rate.append(element('option',n+'×',{value:n}));
  rate.value=['0.75','1','1.25','1.5'].includes(String(prefs.rate))?String(prefs.rate):'1';rate.addEventListener('change',()=>{prefs.rate=rate.value;savePrefs()});
  const panel=element('section','',{class:'vl-voice-popover',hidden:'','aria-label':'语音设置'});
  const msg=element('div','',{role:'status','aria-live':'polite',class:'vl-voice-status'});
  const notice=element('div','',{role:'status','aria-live':'polite',class:'vl-voice-notice',hidden:''});
  const playback=element('div','',{class:'vl-playback',hidden:'',role:'group','aria-label':'朗读播放器'});
  const playbackLabel=element('span','',{class:'vl-playback-label','aria-live':'polite'});
  const say=(t,show=true)=>{msg.textContent=t;clearTimeout(toastTimer);notice.textContent=t;
    if(panel.hidden&&show&&t&&!recording){notice.hidden=false;toastTimer=setTimeout(()=>{notice.hidden=true;},4200);}
    else notice.hidden=true;
  };
  let nativeVoices=[],lastBackend=null,voiceList=[],chosenVoice=typeof prefs.voices?.[language.value]==='string'?prefs.voices[language.value]:null;
  const onState=state=>{
    const map={loading:'准备朗读…',playing:'正在朗读',paused:'已暂停',stopped:'',done:'朗读完成',error:'朗读失败，请尝试其他声音',ready:'点击播放'};
    playback.dataset.state=state;playbackLabel.textContent=map[state]||'';
    playback.hidden=['stopped','done'].includes(state);
    playPause.innerHTML=svg(state==='paused'||state==='ready'?'play':'pause');
    playPause.setAttribute('aria-label',state==='paused'||state==='ready'?'继续朗读':'暂停朗读');
    playPause.title=playPause.getAttribute('aria-label');
    if(state==='error')say(map[state]);
  };
  const player=voicePlayer(synth,win.SpeechSynthesisUtterance,onState);
  const audio=element('audio','',{controls:'',hidden:'','aria-label':'本地语音播放'});
  const nativePlayer=nativeVoicePlayer(win,audio,onState);
  const stopAll=()=>{player.stop();nativePlayer.stop();};const currentPlayer=()=>lastBackend==='native'?nativePlayer:player;
  const playPause=btn('暂停朗读',()=>{if(['paused','ready'].includes(playback.dataset.state))currentPlayer().resume();else currentPlayer().pause();},'pause','pause','vl-mini');
  const stopPlay=btn('停止朗读',stopAll,'stop','square','vl-mini');
  const replay=btn('重新朗读',()=>currentPlayer().replay(),'replay','replay','vl-mini');
  playback.append(element('span','',{class:'vl-playing-dot'}),playbackLabel,playPause,replay,stopPlay,audio);
  let fileFrame=null;
  function closeFile(){if(fileFrame){fileFrame.remove();fileFrame=null;}fileToggle.textContent='转写音频文件';}
  function openPanel(open=true){panel.hidden=!open;settings.setAttribute('aria-expanded',String(open));if(open)notice.hidden=true;else closeFile();}
  const settings=btn('语音设置',()=>openPanel(panel.hidden),'settings','settings','vl-round');
  settings.setAttribute('aria-expanded','false');
  const closeSettings=btn('关闭设置',()=>openPanel(false),'close-settings','close','vl-mini');
  const mic=btn('语音输入',async()=>{
    if(recording){recording.stop();return;}
    if(starting)return;
    if(localState!=='available'){openPanel(true);await refresh(true);return;}
    openPanel(false);starting=true;updateMic();
    let target=activeInput?.isConnected?activeInput:anchor;
    if(!target||target.disabled){starting=false;updateMic();say('当前输入框不可用');return;}
    captured='';const recordLang=language.value;
    try{
      await startLocalRecognition(Ctor,recordLang,{
        onStart(rec){if(destroyed||language.value!==recordLang)throw new Error('语音输入已取消');recording=rec;updateMic();say('正在本机识别（不会自动发送）');interval=setTimeout(()=>rec.stop(),60000);},
        onResult(final,interim){if(!recording)return;if(final){captured=appendTranscript(captured,final);target.value=appendTranscript(target.value,final);target.dispatchEvent(new Event('input',{bubbles:true}));}msg.textContent=interim?'识别中：'+interim:'已写入草稿';},
        onError(error){say('本地识别未完成：'+error+'；可继续输入。');},
        onEnd(){recording=null;clearTimeout(interval);starting=false;updateMic();refresh(false);if(captured)say('已转写到草稿，可编辑后发送。');}
      });
    }catch(e){recording=null;starting=false;clearTimeout(interval);updateMic();say(e.message+'，可继续输入。');}
  },'mic','mic','vl-round vl-mic');
  function updateMic(){
    mic.disabled=starting&&!recording;mic.classList.toggle('recording',!!recording);
    mic.setAttribute('aria-pressed',String(!!recording));
    mic.innerHTML=recording?svg('square'):svg('mic');
    const title=recording?'停止录音':localState==='available'?'语音输入':'语音输入 · 点击配置';
    mic.title=title;mic.setAttribute('aria-label',title);recordingStatus.hidden=!recording;
  }
  const recordingStatus=element('span','录音中',{class:'vl-recording-label',hidden:'',role:'status'});
  const pack=btn('下载本地语音包',async()=>{pack.disabled=true;say('正在下载语言包（不会发送录音）…');const ok=await installLocalPack(Ctor,language.value);await refresh(false);say(ok?'本地语音包已安装':'语言包不可用，请键盘输入');},'pack',null,'vl-primary');
  function listFor(lang){
    const prefix=lang.split('-')[0].toLowerCase(),matching=nativeVoices.filter(v=>v.lang.split('-')[0].toLowerCase()===prefix);
    const exactFirst=(a,b)=>Number(b.lang===lang)-Number(a.lang===lang);
    return [...matching.filter(v=>v.engine==='kokoro').sort(exactFirst),...localVoices(synth,lang).sort(exactFirst),...matching.filter(v=>v.engine!=='kokoro').sort(exactFirst)];
  }
  function repopulate(){
    voices.replaceChildren();voiceList=listFor(language.value);
    voiceList.forEach((v,i)=>voices.append(element('option',v.name+(v.engine==='kokoro'?' · 本地神经音色':v.native?' · Windows':''),{value:String(i)})));
    if(!voiceList.length)voices.append(element('option','没有本地声音',{value:''}));
    else{const idx=voiceList.findIndex(v=>v.name===chosenVoice);voices.value=String(idx>=0?idx:0);}
    voices.disabled=!voiceList.length;return voiceList;
  }
  voices.addEventListener('change',()=>{chosenVoice=voiceList[Number(voices.value)]?.name||null;if(!prefs.voices||typeof prefs.voices!=='object')prefs.voices={};prefs.voices[language.value]=chosenVoice;savePrefs();});
  function autoVoice(text){
    const lang=/[\u3400-\u9fff]/.test(text)?'zh-CN':/[A-Za-z]/.test(text)?(language.value==='en-GB'?'en-GB':'en-US'):language.value;
    if(lang===language.value)return voiceList[Number(voices.value)];
    const list=listFor(lang);return list.find(v=>v.name===prefs.voices?.[lang])||list[0]||voiceList[Number(voices.value)];
  }
  async function speak(text,auto=false){
    try{if(!text?.trim())throw Error('没有可朗读的文字');const voice=auto?autoVoice(text):voiceList[Number(voices.value)];if(!voice)throw Error('没有本地朗读声音');if(!panel.hidden)openPanel(false);stopAll();lastBackend=voice.native?'native':'browser';await currentPlayer().play(text,voice,rate.value);}
    catch(e){say(e.message||'无法朗读');}
  }
  const preview=btn('试听音色',()=>speak(language.value.startsWith('zh')?'我们来学一个概念。栈是一种后进先出的数据结构。':'Let us learn a new concept. A stack is a last in, first out data structure.'),'preview',null,'vl-secondary');
  const read=btn('朗读选中文字',()=>speak(selected||win.getSelection()?.toString()||'',true),'read-selection',null,'vl-secondary');
  read.addEventListener('pointerdown',()=>{const text=win.getSelection()?.toString();if(text?.trim()) selected=text;});
  const readDraft=btn('朗读草稿',()=>speak((activeInput?.isConnected?activeInput:anchor)?.value||'',true),'read-draft',null,'vl-secondary');
  function answerText(ans){const clone=ans.cloneNode(true);clone.querySelectorAll('button,script,style,input,textarea,[aria-hidden=true]').forEach(e=>e.remove());return clone.textContent;}
  const latest=btn('朗读最近回答',()=>{const ans=Array.from(document.querySelectorAll('article.qa .a')).filter(e=>e.id!=='pending').at(-1);if(ans)speak(answerText(ans),true);else say('还没有可朗读的回答');},'read-last',null,'vl-secondary');
  async function refresh(announce=false){const seq=++checkSeq,lang=language.value;repopulate();const state=await recognitionState(Ctor,lang);if(destroyed||seq!==checkSeq)return;localState=state;updateMic();pack.hidden=state!=='downloadable'||typeof Ctor?.install!=='function';pack.disabled=starting||!!recording;
    msg.textContent=state==='available'?'本地语音输入已就绪':state==='downloadable'?'首次使用需下载本地语音包':state==='downloading'?'语言包正在下载':'本机识别不可用，仍可键盘输入';
    if(announce&&!panel.hidden)notice.hidden=true;
  }
  language.addEventListener('change',()=>{prefs.language=language.value;chosenVoice=typeof prefs.voices?.[language.value]==='string'?prefs.voices[language.value]:null;savePrefs();if(recording)recording.abort();stopAll();refresh(true);});
  synth?.addEventListener?.('voiceschanged',repopulate);
  win.fetch('/api/voice/voices').then(r=>r.ok?r.json():{}).then(v=>{nativeVoices=Array.isArray(v.voices)?v.voices.filter(x=>x.native===true&&x.localService===true):[];repopulate();}).catch(()=>{});
  win.addEventListener('vibe-voice-speak-selection',event=>{if(typeof event.detail?.text==='string')speak(event.detail.text.slice(0,16000),true);});
  document.addEventListener('selectionchange',()=>{const t=win.getSelection()?.toString();if(t?.trim())selected=t.slice(0,16000);});
  document.addEventListener('focusin',e=>{if(e.target.matches?.(selector+', .card-input'))activeInput=e.target;});
  document.addEventListener('click',e=>{
    const answer=e.target.closest?.('[data-vl-speak]');if(answer){const ans=answer.closest('article.qa')?.querySelector('.a');if(ans){e.preventDefault();e.stopPropagation();speak(answerText(ans),true);}return;}
    if(!panel.hidden&&!root.contains(e.target))openPanel(false);
  },true);
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!panel.hidden){openPanel(false);settings.focus();}});
  const filePanel=element('div','',{class:'vl-voice-file'});
  const fileToggle=btn('转写音频文件',()=>{
    if(fileFrame){closeFile();return;}fileFrame=element('iframe','',{src:'/_voice-file',title:'本地音频转写',allow:"microphone 'none'; camera 'none'",height:'310'});
    fileFrame.addEventListener('load',()=>fileFrame?.contentWindow?.postMessage({kind:'vibe-voice-init',lang:language.value},win.location.origin));
    filePanel.append(fileFrame);fileToggle.textContent='关闭音频转写';
  },'file',null,'vl-secondary');
  win.addEventListener('message',event=>{
    if(!fileFrame||event.source!==fileFrame.contentWindow||event.origin!==win.location.origin||event.data?.kind!=='vibe-voice-draft'||typeof event.data.text!=='string'||event.data.text.length>16000)return;
    const target=activeInput?.isConnected?activeInput:anchor;if(!target||target.disabled)return;
    target.value=appendTranscript(target.value,event.data.text);target.dispatchEvent(new Event('input',{bubbles:true}));closeFile();openPanel(false);say('音频文字已带入学习草稿。');
  });
  win.addEventListener('pagehide',()=>{destroyed=true;clearTimeout(interval);clearTimeout(toastTimer);recording?.abort();stopAll();closeFile();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden){recording?.abort();closeFile();}});
  const head=element('div','',{class:'vl-panel-head'}),heading=element('div','',{class:'vl-panel-title'});heading.append(element('strong','语音设置'),element('small','本地处理 · 不上传录音'));head.append(heading,closeSettings);
  const fields=element('div','',{class:'vl-fields'});
  function field(label,control){const el=element('label','',{class:'vl-field'});el.append(element('span',label),control);return el;}
  fields.append(field('语言',language),field('音色',voices),field('语速',rate));
  const actions=element('div','',{class:'vl-panel-actions'});actions.append(preview,fileToggle,read,readDraft);if(root.dataset.input==='#ask-input')actions.append(latest);
  panel.append(head,fields,pack,msg,actions,filePanel);
  root.append(mic,recordingStatus,settings,playback,panel,notice);updateMic();refresh();
}

if(typeof document!=='undefined'){
  for(const root of document.querySelectorAll('[data-vibe-voice]')) mountVoice(root);
}
