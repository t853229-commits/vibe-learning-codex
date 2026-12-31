// On-demand local worker. It receives text through stdin and returns an in-memory PCM WAV.
import path from 'node:path';
import {createRequire} from 'node:module';
import {kokoroCatalog} from './voice-kokoro.mjs';
export function makeWav(samples, sampleRate){
 if(!Number.isInteger(sampleRate)||sampleRate<8000||sampleRate>48000||!samples.length||samples.length*2+44>16*1024*1024)throw new Error('invalid_audio');
 const b=Buffer.alloc(44+samples.length*2);
 b.write('RIFF',0);b.writeUInt32LE(b.length-8,4);b.write('WAVE',8);b.write('fmt ',12);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(sampleRate,24);b.writeUInt32LE(sampleRate*2,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(samples.length*2,40);
 for(let i=0;i<samples.length;i++){const x=Number(samples[i]);const n=Number.isFinite(x)?Math.round(Math.max(-1,Math.min(1,x))*32767):0;b.writeInt16LE(n,44+i*2);}
 return b;
}
async function main(){
 let size=0;const input=[];for await(const chunk of process.stdin){size+=chunk.length;if(size>8192)throw Error('invalid_input');input.push(chunk);}
 const req=JSON.parse(Buffer.concat(input).toString('utf8'));
 if(typeof req.text!=='string'||!req.text.trim()||req.text.length>500||!kokoroCatalog.some(v=>v.id===req.sid)||!Number.isFinite(req.speed)||req.speed<.5||req.speed>2)throw Error('invalid_request');
 const root=path.resolve(process.argv[2]),m=path.join(root,'kokoro-multi-lang-v1_1');
 const require=createRequire(path.join(root,'package.json'));const sherpa=require('sherpa-onnx-node');
 const config={model:{kokoro:{model:path.join(m,'model.onnx'),voices:path.join(m,'voices.bin'),tokens:path.join(m,'tokens.txt'),dataDir:path.join(m,'espeak-ng-data'),lexicon:[path.join(m,'lexicon-us-en.txt'),path.join(m,'lexicon-zh.txt')].join(',')},debug:false,numThreads:2,provider:'cpu'},maxNumSentences:1};
 const tts=new sherpa.OfflineTts(config);
 const generationConfig=new sherpa.GenerationConfig({sid:req.sid,speed:req.speed,silenceScale:.5});
 const audio=tts.generate({text:req.text,generationConfig});
 process.stdout.write(makeWav(audio.samples,audio.sampleRate));
}
if(process.argv[1] && process.argv[1].endsWith('voice-kokoro-worker.mjs'))main().catch(()=>{process.exitCode=1;});
