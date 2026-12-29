// Adapted for Infuse, 2026-12-29. SPDX-License-Identifier: AGPL-3.0-only
'use strict'
// Index a compact, unmodified AVC + AAC stream for compatible Infuse clients.
// One stable mapping is used for the entire HTTP session, including HEAD.
const M=require('./speed-mkv'),C=require('./speed-remux')
const disabled=new Map(),zeros=Buffer.alloc(128*1024)
const timeout=(job,ms)=>{
 let timer
 return Promise.race([job,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('budget')),ms);timer.unref()})]).finally(()=>clearTimeout(timer))
}
const safeReason=e=>/^[a-z ]{1,28}$/.test(e?.message||'')?e.message:'other'
function remember(id){
 if(disabled.size>256)disabled.delete(disabled.keys().next().value)
 disabled.set(id,Date.now()+3600000)
}
function input(pl,parts,port,j){
 const u=new URL(parts[j])
 if(!u.pathname.startsWith('/api/emby/hls/'))throw Error('segment')
 return pl.pinned?.get(j)||pl.warm?.get(j)||pl.completed?.get(j)||pl.resumeParts?.get(j)||require('./segment-cache')(port,u,pl.rows?.[j],false,pl.priorityRead)
}
// Limit overdraw: only process the highest-ranked candidate while its
// remaining probes are in flight. A cancelled race must never start new work.
async function make(b){
 const twin=C.take(b)
 if(twin)try{
    const o=M.decode(twin);o.inline=true;return o
 }catch{}
 return M.decode(await C.convert(b))
}
function overlap(pl,valid){
 if(!pl.pinned||pl.seed||/#EXT-X-(?:GAP|DISCONTINUITY|MAP|BYTERANGE|I-FRAMES-ONLY)\b/.test(pl.text))return
 const seed=pl.seed=new Map(),rows=pl.rows
 for(const [n,raw] of pl.pinned){
   raw.then(b=>{
     if(!valid()||pl.seed!==seed||pl.rows!==rows||pl.indexTask||pl.alternateAudio||b.length>4000000)return
     const job=make(b)
     job.catch(()=>{})
     seed.set(n,{job,raw})
   }).catch(()=>{})
 }
}
function check(ok,why){if(!ok)throw Error(why)}
async function build(pl,port,load=make){
 const parts=pl.text.split(/\r?\n/).map(l=>l.trim()).filter(l=>l&&!l.startsWith('#'))
 const ds=Array.from(pl.text.matchAll(/^#EXTINF:([0-9.]+)/gm),m=>Number(m[1]))
 const count=ds.length
 check(count>=5&&count===parts.length&&count<=7200&&ds.every(n=>n>.25&&n<22),'duration')
 check(!/#EXT-X-(?:GAP|DISCONTINUITY|MAP|BYTERANGE|I-FRAMES-ONLY)\b/.test(pl.text),'nonlinear')
 check([0,1,2,count-1].every(j=>pl.pinned?.has(j)),'unverified')
 const ms=[0];let elapsed=0
 for(const t of ds){elapsed+=t;ms.push(Math.round(elapsed*1000))}
 check(elapsed>10&&elapsed<=21600,'duration')
 const required=[0,1,2,count-1],fixed=new Map(),pending=new Map(),cache=new Map()
 const initial=pl.seed||new Map()
 delete pl.seed
 const raw=async j=>{
   const pre=initial.get(j)
   if(pre&&pre.raw===pl.pinned?.get(j)){
     initial.delete(j)
     try{return await pre.job}catch(err){if(err.message!=='remux busy')throw err}
   }
   return load(await input(pl,parts,port,j),j)
 }
 const seeds=initial.size
 const samples=await Promise.all(required.map(raw))
 initial.clear()
 const warmed=[]
 // Already resident bytes can be packed exactly. Never block an index
 // waiting for additional network reads.
 for(let j=3;j<Math.min(9,count-1);j++){
  const b=pl.completed?.get(j)
  if(!b)break
  if(b.length>1900000)break
  warmed.push(j)
 }
 const a=samples[0],lead=Math.max(0,a.firstVideo-a.firstAudio)
 const normalize=(v,j)=>{
  check(a.signature===v.signature,'changed format')
  check(Math.abs(v.firstVideo-a.firstVideo-ms[j])<260,'timestamp')
  check(Math.abs(v.lastVideo-v.firstVideo-ds[j]*1000)<400,'segment duration')
  check(Math.abs(v.lastVideo-v.lastAudio)<820,'audio duration')
  const b=M.clusters(v,lead+ms[j]-v.firstVideo)
  return b
 }
 for(let n=0;n<required.length;n++)fixed.set(required[n],normalize(samples[n],required[n]))
 if(warmed.length&&pl.preparingPreview){
   // Only spend a short CPU budget on this when browsing the movie page.
   let done=false
   const work=async()=>{while(warmed.length&&!done){
     const j=warmed.shift()
     try{const q=normalize(await raw(j),j);if(!done)fixed.set(j,q)}catch{return}
   }}
   try{await timeout(Promise.all([work(),work()]),320)}catch{}finally{done=true}
 }
 const slots=ds.map((t,j)=>{
   if(fixed.has(j))return fixed.get(j).length
   // Reserve space for bitrate changes. Unused bytes form an EBML Void, so
   // they never expand the individual audio or video packets.
   return Math.min(12713984,Math.max(2097152,Math.ceil(Math.max(900000,(pl.peakRate||0)*2.2)*t/4096)*4096))
 })
 const header=M.indexOf(a,ms,slots,lead)
 let held=0
 function read(j){
   if(fixed.has(j))return Promise.resolve(fixed.get(j))
   if(cache.has(j)){const b=cache.get(j);cache.delete(j);cache.set(j,b);return Promise.resolve(b)}
   if(pending.has(j))return pending.get(j)
   const work=raw(j).then(v=>{
     const b=normalize(v,j)
     check(slots[j]===b.length||slots[j]-b.length>=2,'large cluster')
     cache.set(j,b);held+=b.length
     while(cache.size>12||held>14500000){
       const old=cache.keys().next().value
       held-=cache.get(old).length;cache.delete(old)
     }
     return b
   }).finally(()=>pending.delete(j))
   pending.set(j,work)
   return work
 }
 return {...header,slots,ms,read,width:a.width,height:a.height,count,lead,seeds,exact:fixed.size,inline:samples.filter(x=>x.inline).length}
}
function begin(out,port){
 const pl=out?.playlist
 if(!pl?.pinned||pl.indexTask||disabled.get(out.movieId)>Date.now()){
  if(pl&&!pl.indexTask)delete pl.seed
  return
 }
 const begin=Date.now()
 pl.indexTask=timeout(build(pl,port),1800).then(layout=>{
  console.log('V19 plan',out.movieId,'mkv',Date.now()-begin,layout.count,layout.Size,layout.header.length,layout.seeds,layout.exact,layout.inline)
  return layout
 },e=>{delete pl.seed;console.log('V19 plan',out.movieId,'ts',Date.now()-begin,safeReason(e));return null})
}
async function choose(out){
 const pl=out?.playlist
 if(!pl)return null
 if(pl.indexDecision!==undefined)return pl.indexDecision
 if(!pl.indexTask)return null
 const v=await pl.indexTask
 if(pl.indexDecision===undefined)pl.indexDecision=v
 return pl.indexDecision
}
function parse(range,total){
 if(!range)return [0,total-1,200]
 const m=/^bytes=(\d*)-(\d*)$/i.exec(String(range).trim())
 if(!m||(!m[1]&&!m[2])||!Number.isSafeInteger(+m[1])||!Number.isSafeInteger(+m[2]))return
 const a=m[1]?+m[1]:Math.max(0,total-(+m[2]))
 const b=m[1]&&m[2]?Math.min(total-1,+m[2]):total-1
 if(a>b||a>=total)return
 return [a,b,206]
}
async function serve(req,res,out,view,trace){
 const total=view.Size,range=parse(req.headers.range,total)
 if(!range){res.writeHead(416,{'Content-Range':'bytes */'+total});return res.end()}
 const [lo,hi,status]=range,head={'Content-Type':'video/x-matroska','Content-Length':hi-lo+1,'Cache-Control':'no-store','Accept-Ranges':'bytes'}
 if(status===206)head['Content-Range']='bytes '+lo+'-'+hi+'/'+total
 res.writeHead(status,head);res.flushHeaders()
 if(req.method==='HEAD')return res.end()
 const ab=new AbortController()
 res.once('close',()=>ab.abort())
 const start=Date.now(),id=out.movieId
 let sent=0,held=0,wait=0,raw=0
 const state=trace&&(trace.reads?.length||0)<16?{lo,at:start-trace.t0}:null
 if(state)(trace.reads ||= []).push(state)
 const send=async(b,content)=>{
  for(let n=0;n<b.length;n+=262144){
   if(ab.signal.aborted)throw Error('closed')
   const c=b.subarray(n,n+262144)
   sent+=c.length
   if(content)raw+=c.length
   if(state){state.n=sent;state.raw=raw;state.stall=held;state.up=wait}
   if(!res.write(c)){
    const t=Date.now()
    if(state)state.block=t
    await require('node:events').once(res,'drain',{signal:ab.signal})
    held+=Date.now()-t
    if(state){state.block=null;state.stall=held}
   }
  }
 }
 const {offsets,header,slots}=view
 const warm=j=>{if(j>=0&&j<slots.length&&out.playlist.mayReadAhead?.()!==false)view.read(j).catch(()=>{})}
 try{
   if(lo<header.length)await send(header.subarray(lo,hi+1),true)
   let j=offsets.findIndex(x=>x>lo)-1
   if(j<0)j=0
   for(;j<slots.length&&hi>=offsets[j];j++){
    if(ab.signal.aborted)throw Error('closed')
    const low=Math.max(0,lo-offsets[j]),high=Math.min(slots[j],hi+1-offsets[j])
    const q=view.read(j),t=Date.now()
    if(state)state.pending=t
    if(hi>=offsets[j+1])warm(j+1)
    if(hi>=offsets[j+2]&&(!out.playlist.preparingPreview||out.playlist.playedLocally||j>8))warm(j+2)
    if(j<2&&hi>=offsets[3]&&(!out.playlist.preparingPreview||out.playlist.playedLocally))warm(3)
    let b
    try{b=await q} catch(e){if(ab.signal.aborted)throw e;b=await view.read(j)}
    wait+=Date.now()-t
    if(state){state.pending=null;state.up=wait}
    if(low<b.length)await send(b.subarray(low,high),true)
    if(high>b.length){
      const gap=slots[j]-b.length,h=M.pad(gap)
      const at=Math.max(0,low-b.length),last=high-b.length
      if(at<h.length)await send(h.subarray(at,last),false)
      for(let n=Math.max(at,h.length);n<last;n+=zeros.length)await send(zeros.subarray(0,last-n),false)
    }
   }
   res.end()
 }catch(e){
   if(!ab.signal.aborted){
     remember(id)
     out.playlist.indexBroken=true
     console.log('V19 end',id,'error',safeReason(e),sent)
     res.destroy()
   }
 }finally{
   if(state){state.closed=Date.now()-trace.t0;state.pending=null;state.block=null}
   if(lo===0||wait>2000)console.log('V19 close',id,lo,Date.now()-start,sent,raw,wait,held)
 }
}
function report(t,id){
 if(!t)return
 const now=Date.now()
 const rows=t.reads||[]
 const ns=rows.map(r=>[r.at,r.lo,r.n||0,r.raw||0,(r.up||0)+(r.pending?now-r.pending:0),(r.stall||0)+(r.block?now-r.block:0)])
 console.log('V19 result',id,t.format,t.ms,now-t.t0,rows.length,JSON.stringify(ns.slice(0,4)))
}
module.exports={build,choose,begin,serve,report,parse,overlap}
