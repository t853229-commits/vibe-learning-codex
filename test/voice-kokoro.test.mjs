import test from 'node:test';
import assert from 'node:assert/strict';
import {kokoroCatalog,kokoroRuntime,kokoroVoices,validateKokoro,kokoroSpeak,isKokoroVoice} from '../voice-kokoro.mjs';
import {makeWav} from '../voice-kokoro-worker.mjs';
test('Kokoro allowlist, local runtime and strict request validation',()=>{
 assert.equal(kokoroRuntime('this-directory-does-not-exist'),null);
 assert.ok(kokoroCatalog.some(x=>x.lang==='zh-CN'));assert.ok(kokoroCatalog.some(x=>x.lang==='en-US'));assert.ok(kokoroCatalog.every(x=>x.localService&&x.native));
 assert.deepEqual(kokoroCatalog.filter(v=>v.lang==='zh-CN'&&v.name.includes('女声')).map(v=>v.id),[30]);assert.equal(kokoroCatalog.find(v=>v.lang==='zh-CN').id,30);
 const v=kokoroCatalog[0];assert.equal(isKokoroVoice(v.name),true);
 assert.equal(validateKokoro({voice:v.name,text:'A short sentence.',rate:1}).id,v.id);
 assert.throws(()=>validateKokoro({voice:'Kokoro arbitrary',text:'x',rate:1}));
 assert.throws(()=>validateKokoro({voice:v.name,text:'x'.repeat(501),rate:1}));
 assert.throws(()=>validateKokoro({voice:v.name,text:'x',rate:0}));
});
test('WAV encoding is bounded and clips samples',()=>{
 const b=makeWav([0,.5,-1,1,NaN],24000);assert.equal(b.toString('ascii',0,4),'RIFF');assert.equal(b.readUInt32LE(24),24000);assert.equal(b.readInt16LE(48),-32767);assert.equal(b.readInt16LE(52),0);
 assert.throws(()=>makeWav([],24000));
});
test('real optional Kokoro runtime synthesizes Chinese and English locally',{timeout:100000},async t=>{
 const v=kokoroVoices();if(!v.length){t.skip('optional local model not installed');return;}
 const controller=new AbortController();const cancelled=kokoroSpeak({voice:v[0].name,text:'A cancelled test.',rate:1},{signal:controller.signal});controller.abort();await assert.rejects(cancelled,/voice_cancelled/);
 for(const lang of ['zh-CN','en-US']){
  const voice=v.find(x=>x.lang===lang),start=Date.now();
  const wav=await kokoroSpeak({voice:voice.name,text:lang==='zh-CN'?'栈是一种后进先出的数据结构。':'A stack is a last in, first out data structure.',rate:1});
  assert.equal(wav.toString('ascii',0,4),'RIFF');assert.ok(wav.length>1000);
  console.log('Kokoro local synthesis',lang,'bytes',wav.length,'ms',Date.now()-start);
 }
});
