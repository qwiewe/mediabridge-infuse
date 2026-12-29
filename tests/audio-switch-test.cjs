'use strict'
const v=require('../server/modules/emby/audio-policy'),assert=require('node:assert/strict')
const pl=()=>({rows:Array.from({length:12},(_,i)=>'#EXTM3U\n#EXTINF:3,\nhttp://127.0.0.1/test/'+i+'\n#EXT-X-ENDLIST\n')})
const indices=[0,6,11]
;(async()=>{
 const x=pl(),p=await v.pick(x,indices,j=>Promise.resolve(j),5000,()=>true)
 assert.deepEqual(p,indices)
 assert(!x.alternateAudio)
 const z=pl(),calls=[]
 z.early=Promise.resolve('a');z.completed=new Map()
 const r=await v.pick(z,indices,async j=>{
   const alt=z.rows[j].includes(v.marker)
   calls.push([j,alt]);if(!alt&&j===6)throw Error('sample rate not set')
   return alt?'alternate':'default'
 },5000,()=>true)
 assert(r.every(x=>x==='alternate'))
 assert(z.rows.every(row=>row.includes(v.marker)))
 assert.equal(calls.length,6)
 assert(!z.early&&!z.completed)
 assert((await Promise.all(z.pinned.values())).every(x=>x==='alternate'))
 const e=pl()
 await assert.rejects(()=>v.pick(e,indices,async j=>{throw Error(e.alternateAudio?'no alternate audio':'sample rate not set')},5000,()=>true),/no alternate audio/)
 const net=pl()
 await assert.rejects(()=>v.pick(net,indices,async j=>{throw Error('network')},5000,()=>true),/network/)
 assert(!net.alternateAudio)
 const late=pl()
 await assert.rejects(()=>v.pick(late,indices,async j=>{throw Error('sample rate not set')},5000,()=>false))
 assert(!late.alternateAudio)
 console.log('PASS full-route audio selection, no silent fallback, timeout/network isolation, cancelled race')
})().catch(err=>{console.error(err);process.exitCode=1})
