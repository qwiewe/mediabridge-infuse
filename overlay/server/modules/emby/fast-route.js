// Adapted for Infuse, 2026-12-29. SPDX-License-Identifier: AGPL-3.0-only
'use strict'
// Save stable catalogue coordinates only. Always let the configured provider
// refresh the media reference, and validate title + line + target before use.
const TTL=7*86400000
const valid=s=>typeof s==='string'&&s.length>0&&s.length<=140&&!/[\u0000-\u001F<>/?#&=@\\]/.test(s)
const enabled=(domain,x)=>domain?.selection?.enabled?.some(a=>a.source===x.source&&a.key===x.key)
const label=s=>String(s||'').normalize('NFKC').trim()
function sameRef(x,y){return ['source','key','vodId','name','year','flag','target','total','slot'].every(k=>x[k]===y[k])}
function descriptor(entry,detail,line,t) {
 if(entry.source!=='yunvod/default'||!t?.ref||!String(t.ref).startsWith('yunvod/'))return
 const x={source:entry.source,key:entry.key,vodId:String(detail.vodId||''),name:label(detail.name),year:String(detail.year||''),flag:label(line.flag),target:label(t.name),total:Number(line.episodeCount||line.episodes?.length||0),slot:Number(t.index)}
 if(!valid(x.key)||!/^[\w.-]{1,100}$/.test(x.vodId)||!valid(x.name)||!valid(x.flag)||!valid(x.target)||!/^([12]\d{3})?$/.test(x.year))return
 if(!Number.isSafeInteger(x.total)||x.total<1||x.total>15000||!Number.isSafeInteger(x.slot)||x.slot<1||x.slot>x.total)return
 return x
}
const ready=new WeakSet()
function init(db){
 if(!ready.has(db)){
  db.exec('create table if not exists catalogue_hint(id text primary key, descriptors text, updated int)')
  ready.add(db)
 }
}
function save(db,id,rows,best,hash) {
 init(db)
 const hints=rows.filter(x=>x._hint).sort((a,b)=>Number(hash(b.Id)===best)-Number(hash(a.Id)===best))
 if(!hints.length||hash(hints[0].Id)!==best)return
 const now=Date.now()
 db.prepare('insert or replace into catalogue_hint values(?,?,?)').run(id,JSON.stringify(hints.slice(0,5).map(t=>t._hint)),now)
 if(!save.at||now-save.at>3600000){
  save.at=now
  db.prepare('delete from catalogue_hint where updated<?').run(now-TTL)
 }
}
function forget(db,id){
 init(db)
 db.prepare('delete from catalogue_hint where id=?').run(id)
}
async function reuse(db,id,agg,pack,hash){
 init(db)
 const z=db.prepare('select descriptors from catalogue_hint where id=? and updated>?').get(id,Date.now()-TTL)
 if(!z)return null
 const scope=agg.ensureDomain('tmdb')
 const candidates=JSON.parse(z.descriptors).filter(x=>x.source==='yunvod/default'&&enabled(scope,x)).slice(0,3)
 if(!candidates.length)return null
 const results=[]
 async function single(x){
  const r=await agg.detail({domain:'tmdb',source:x.source,site:x.key,vodId:x.vodId,pick:'items',detailTimeoutMs:2500})
  const site=r?.sites?.[0],detail=site?.detail
  if(!site||!detail||!r.ok||!enabled(agg.ensureDomain('tmdb'),x))throw Error('no candidate')
  const lines=detail.lines.filter(l=>label(l.flag)===x.flag)
  if(lines.length!==1)throw Error('line changed')
  const l=lines[0],items=l.items?.filter(t=>label(t.name)===x.target)
  if(items?.length!==1)throw Error('target changed')
  const t=items[0],hint=descriptor(site,detail,l,t)
  if(!hint||!sameRef(hint,x))throw Error('identity changed')
  const ms={Id:pack(t.ref,l.playVia),_site:hash([site.source,site.key,l.flag].join('|'))}
  Object.defineProperty(ms,'_hint',{value:hint})
  results.push(ms)
  return ms
 }
 let timer
 try {
  const jobs=candidates.map(single)
  const done=Promise.any(jobs).catch(()=>null)
  await Promise.race([done,new Promise(resolve=>{timer=setTimeout(resolve,1550);timer.unref()})])
  if(results.length&&results.length<candidates.length)await Promise.race([Promise.allSettled(jobs),new Promise(r=>setTimeout(r,80))])
  return results.length?results.slice():null
 }finally{clearTimeout(timer)}
}
module.exports={save,reuse,forget,descriptor}
