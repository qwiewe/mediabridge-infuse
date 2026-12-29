// Adapted for Infuse, 2026-12-29. SPDX-License-Identifier: AGPL-3.0-only
'use strict'
// Choose a consistent track for the ENTIRE playlist. Do not mix languages
// mid-stream or discard a broken audio track and report silent success.
const marker='#MB-AUDIO:alternate'
function alternate(rows){
 return rows.map(row=>row.replace(/^#EXTM3U\r?\n/,'#EXTM3U\n'+marker+'\n'))
}
function fault(stderr){
 const s=String(stderr)
 return /sample rate not set|unspecified sample rate|invalid sample rate|channel layout not set/i.test(s)
}
async function pick(pl,indices,read,limit,valid){
 const held=pl.pinned=new Map()
 const wait=async ms=>{
  let timer
  try{
    return await Promise.race([Promise.all(held.values()),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('slow')),ms);timer.unref()})])
  }finally{clearTimeout(timer)}
 }
 const start=Date.now()
 try{return await readAll(limit)}
 catch(err){
  if(!pl.rows?.length||!fault(err?.message)||!valid()||Date.now()-start>limit-2000)throw err
  pl.rows=alternate(pl.rows)
  pl.alternateAudio=true
  // A speculative read for audio track 0 cannot be reused with track 1.
  held.clear()
  delete pl.early;delete pl.completed
  return readAll(limit-(Date.now()-start))
 }
 function readAll(ms){
   for(const j of indices){
    const p=read(j)
    held.set(j,p);p.catch(()=>{})
   }
   return wait(ms)
 }
}
module.exports={marker,alternate,fault,pick}
