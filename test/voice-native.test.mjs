import test from 'node:test';
import assert from 'node:assert/strict';
import {windowsVoices,windowsSpeak,validateSpeak} from '../voice-native.mjs';
test('native voice request strictly bounded; never accepts paths or command arguments',()=>{
 assert.throws(()=>validateSpeak({text:'x',voice:'foo',rate:99}));
 assert.throws(()=>validateSpeak({text:'x'.repeat(1001),voice:'foo',rate:1}));
 assert.throws(()=>validateSpeak({text:'x',voice:'foo\nbar',rate:1}));
 assert.deepEqual(validateSpeak({text:'学习栈',voice:'Local voice',rate:1}),{text:'学习栈',voice:'Local voice',rate:1});
});
test('Windows actual local synthesis creates WAV with no file output', {timeout:45000},async t=>{
 if(process.platform!=='win32'){t.skip('Windows-only');return;}
 const voices=await windowsVoices(); if(!voices.length){t.skip('no Windows desktop voice installed');return;}
 for(const lang of ['zh','en']){
  const v=voices.find(x=>x.lang.startsWith(lang));if(!v){console.log('Missing local OS voice:',lang);continue;}
  const text=lang==='zh'?'Java 的栈是后进先出的数据结构。':'A stack is last in first out.';
  const audio=await windowsSpeak({text,voice:v.name,rate:1});
  assert.equal(audio.toString('ascii',0,4),'RIFF');assert.ok(audio.length>1000);console.log('Local synthesis verified',lang,audio.length);
 }
 await assert.rejects(()=>windowsSpeak({text:'x',voice:'not installed',rate:1}),/voice_not_installed/);
});
