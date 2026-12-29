// Adapted for Infuse, 2026-12-29. SPDX-License-Identifier: AGPL-3.0-only
'use strict'
// Only remux local, already validated MPEG-TS data. Keep both tracks.
const cp=require('node:child_process'),fs=require('node:fs'),fsp=fs.promises,path=require('node:path')
const limit=12582912
let running=0,queue=[]
async function giveSlot(){
 if(running<2){running++;return}
 if(queue.length>8)throw Error('remux busy')
 return new Promise(resolve=>queue.push(resolve))
}
function release(){if(queue.length)queue.shift()();else running--}
async function convert(b){
 if(!Buffer.isBuffer(b)||b.length>limit||b.length<564||b[0]!==71||b[188]!==71||b[376]!==71)throw Error('invalid TS')
 await giveSlot()
 let dir,file
 try{
  const jobs=Number(fs.readFileSync('/sys/fs/cgroup/pids.current')),mem=Number(fs.readFileSync('/sys/fs/cgroup/memory.current'))
  if(jobs>159||mem>1660000000)throw Error('remux capacity')
  const stats=fs.statfsSync('/dev/shm')
  if(stats.bavail*stats.bsize<16*1024*1024)throw Error('remux memory')
  dir=await fsp.mkdtemp('/dev/shm/mb-index-')
  file=path.join(dir,'part.mkv')
  const args=['-nostdin','-v','error','-protocol_whitelist','pipe','-copyts','-probesize','550000','-analyzeduration','1800000','-threads','1','-f','mpegts','-i','pipe:0','-map','0:v:0','-map','0:a:0','-c','copy','-map_metadata','-1','-map_chapters','-1','-avoid_negative_ts','disabled','-f','matroska','-cluster_time_limit','30000','-cluster_size_limit','16000000','-write_crc32','0','-fflags','+bitexact','-n',file]
  await new Promise((resolve,reject)=>{
   const child=cp.execFile('ffmpeg',args,{timeout:4200,maxBuffer:65536,killSignal:'SIGKILL'},(err)=>err?reject(Error('remux failed')):resolve())
   if(child.stdin){child.stdin.on('error',()=>{});child.stdin.end(b)}
  })
  if((await fsp.stat(file)).size>limit+65536)throw Error('remux large')
  return await fsp.readFile(file)
 }finally{
  if(file)await fsp.unlink(file).catch(()=>{})
  if(dir)await fsp.rmdir(dir).catch(()=>{})
  release()
 }
}
// Use one demux pass for initial segments: TS remains authoritative.
// Keep the secondary representation only until the matching buffer is used.
const packed=new WeakMap()
let reserved=0
async function pair(stream,audio){
 if(reserved>=4)return stream([])
 const bytes=13*1024*1024
 let dir,file,claim=false
 try{
   try{
     const stats=fs.statfsSync('/dev/shm')
     if(stats.bavail*stats.bsize<bytes*(reserved+1)+4*1024*1024||
        Number(fs.readFileSync('/sys/fs/cgroup/memory.current'))>1460000000)return stream([])
     reserved++;claim=true
     dir=await fsp.mkdtemp('/dev/shm/mb-index-')
     file=path.join(dir,'first.mkv')
   }catch{return stream([])}
   let raw
   const args=['-map','0:v:0','-map',audio,'-c','copy','-map_metadata','-1','-map_chapters','-1','-avoid_negative_ts','disabled','-f','matroska','-cluster_time_limit','30000','-cluster_size_limit','16000000','-write_crc32','0','-fflags','+bitexact','-fs',String(bytes),'-n',file]
   try{raw=await stream(args)}
   catch(e){if(e.message!=='HLS segment')throw e;return stream([])}
   try{
    const stat=await fsp.stat(file)
    if(stat.size>0&&stat.size<bytes-512*1024&&stat.size<=raw.length+65536){
      const data=await fsp.readFile(file)
      packed.set(raw,data)
    }
   }catch{}
   return raw
 }finally{
   if(file)await fsp.unlink(file).catch(()=>{})
   if(dir)await fsp.rmdir(dir).catch(()=>{})
   if(claim)reserved--
 }
}
function take(b){const value=packed.get(b);if(value)packed.delete(b);return value}
module.exports={convert,pair,take}
