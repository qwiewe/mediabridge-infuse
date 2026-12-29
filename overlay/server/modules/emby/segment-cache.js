// Adapted for Infuse, 2026-12-29. SPDX-License-Identifier: AGPL-3.0-only
'use strict'
const fs=require('node:fs')
const cache=new Map(),queue=[]
const worker=process.env.MB_AUDIT_WORKER==='1'
const parallel=worker?2:5
let active=0
function crowded(){
 try{
   const tasks=Number(fs.readFileSync('/sys/fs/cgroup/pids.current'))
   const mem=Number(fs.readFileSync('/sys/fs/cgroup/memory.current'))
   return tasks>(worker?144:168)||mem>(worker?1510000000:1710000000)
 }catch{return false}
}
const delay=ms=>new Promise(r=>setTimeout(r,ms))
async function limited(fn,priority){
 if(active>=parallel){
   if(queue.length>=48)throw Error('capacity')
   await new Promise(resolve=>queue.push({resolve,priority,at:Date.now()}))
 }else active++
 try{
   for(let k=0;crowded();k++){if(k===12)throw Error('capacity');await delay(140)}
   return await fn()
 }finally{
   const now=Date.now()
   // Never cancel active reads. Queue the actual play ahead of speculative
   // probes, but allow normal and other clients through after a short wait.
   const idx=queue.length&&now-queue[0].at<1600?queue.findIndex(x=>x.priority?.()):-1
   const next=queue.splice(Math.max(0,idx),1)[0]
   if(next)next.resolve()
   else active--
 }
}
function segment(port,u,row,paired=false,priority=null){
 const key=row||'http://127.0.0.1:'+port+u.pathname+u.search
 const old=cache.get(key)
 if(old&&old.until>Date.now()){cache.delete(key);cache.set(key,old);return old.p}
 async function fetchPart(){
   if(row)return limited(()=>require('./vod-hls').read(row,paired&&!worker),priority)
   const r=await fetch(key,{redirect:'error',signal:AbortSignal.timeout(9500)})
   if(!r.ok){await r.body?.cancel();throw Error('status')}
   let size=0
   const chunks=[]
   for await(const c of r.body){if((size+=c.length)>12582912)throw Error('large');chunks.push(c)}
   const b=Buffer.concat(chunks)
   if(b[0]!==71||b[188]!==71||b[376]!==71||b.length%188)throw Error('format')
   return b
 }
 const p=fetchPart().catch(async e=>{
   if(['large','format','capacity','no alternate audio','sample rate not set'].includes(e.message))throw e
   await delay(250)
   return fetchPart()
 })
 cache.set(key,{p,until:Date.now()+45000})
 while(cache.size>(worker?8:16))cache.delete(cache.keys().next().value)
 p.catch(()=>{if(cache.get(key)?.p===p)cache.delete(key)})
 return p
}
module.exports=segment
