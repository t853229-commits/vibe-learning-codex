import test from 'node:test';
import assert from 'node:assert/strict';
import {recognitionState,installLocalPack,startLocalRecognition,localVoices,voicePlayer,appendTranscript,splitSpeech} from '../voice.mjs';
test('recognition requires actual on-device APIs and an installed pack',async()=>{
 let cloudStarts=0;class Cloud{start(){cloudStarts++}}
 assert.equal(await recognitionState(Cloud,'en-US'),'unavailable');
 await assert.rejects(()=>startLocalRecognition(Cloud,'en-US'));assert.equal(cloudStarts,0);
 class Local{static async available(opts){assert.equal(opts.processLocally,true);return opts.langs[0]==='zh-CN'?'available':'downloadable'}
 static async install(opts){assert.equal(opts.processLocally,true);return true}
 processLocally=false;start(){assert.equal(this.processLocally,true);this.onresult({resultIndex:0,results:[Object.assign([{transcript:'Java 栈'}],{isFinal:true})]})}}
 let captured='';await startLocalRecognition(Local,'zh-CN',{onResult:f=>captured=f});assert.equal(captured,'Java 栈');
 assert.equal(await recognitionState(Local,'en-US'),'downloadable');assert.equal(await installLocalPack(Local,'en-US'),true);
 await assert.rejects(()=>startLocalRecognition(Local,'en-US'));assert.equal(await recognitionState(Local,'fr-FR'),'unavailable');
 class FalseLocal extends Local{get processLocally(){return false}set processLocally(x){}};
 // Older implementation with no processLocally property must fail before start.
 class Incompatible{static async available(){return 'available'}start(){throw Error('never start')}}
 await assert.rejects(()=>startLocalRecognition(Incompatible,'zh-CN'),/本地识别控制/);
});
test('local-only playback, chunk ordering, stops pending callback, mixed language drafts',()=>{
 const all=[{name:'EN local',lang:'en-US',localService:true},{name:'Cloud',lang:'en-US',localService:false},{name:'Mandarin',lang:'zh-CN',localService:true}];
 const spoken=[],states=[];const synth={getVoices:()=>all,speak:u=>spoken.push(u),cancel(){},pause(){},resume(){}};
 class U{constructor(t){this.text=t}}
 assert.deepEqual(localVoices(synth,'en-US').map(v=>v.name),['EN local']); assert.deepEqual(localVoices(synth,'zh-CN').map(v=>v.name),['Mandarin']);
 const p=voicePlayer(synth,U,s=>states.push(s));assert.throws(()=>p.play('private',all[1]));
 const text='The stack is last in first out. '.repeat(30);p.play(text,all[0],1.25);assert.equal(spoken[0].rate,1.25);assert.equal(spoken[0].voice,all[0]);spoken[0].onend();assert.equal(spoken.length,2);p.stop();spoken[1].onend();assert.equal(spoken.length,2);
 assert.equal(appendTranscript('Explain','a stack'),'Explain a stack');assert.equal(appendTranscript('学习','Java'),'学习Java');
 assert.ok(splitSpeech('你'.repeat(481)).every(t=>Array.from(t).length<=240));
});
