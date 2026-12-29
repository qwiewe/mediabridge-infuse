// Adapted for Infuse, 2026-12-29. SPDX-License-Identifier: AGPL-3.0-only
'use strict'
// All durable data comes from the existing, private health database. Supply
// only catalogue identifiers to the enabled source, never a stale media link.
const fresh=require('./fast-route'),match=require('./match-v13')
const clean=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{Z}]/gu,'')
const fields=o=>({key:o.key,source:'yunvod/default',vodId:String(o.vodId),flag:o.flag})
function verified(ctx,id){
 const movie=/^tmdb_\d+_movie$/.test(id)
 if(movie){
  const row=ctx.movies.prepare("select m.title,m.yr year,c.reason,c.ok from movies m join checks c using(id) where id=?").get(id)
  if(!row?.ok||row.reason!=='三段通过'||!row.year)return null
  return {type:'movie',title:row.title,year:row.year}
 }
 if(!/^(hongguo|tmdb)_\d+_tv_s\d+_e\d+$/.test(id))return null
 const r=ctx.series.one("select e.sid,e.sn,e.en,e.stop,e.reason,e.ok,e.title ep,e.info,s.title,s.reason status,json_extract(s.meta,'$.year') year from episodes e join shows s on s.id=e.sid where e.id=?",id)
 if(!r?.ok||r.reason!=='三段通过'||!r.title||r.status==='分集变化待复核')return null
 const hg=id.startsWith('hongguo_')
 if(hg&&r.sn!==1)return null
 const layout=ctx.series.query("select en,coalesce(stop,en) hi,json_extract(info,'$.date') air from episodes where sid=? and sn=? and reason is not '分集方式变更' order by en",r.sid,r.sn)
 if(!layout.length||layout.length>5000)return null
 const date=JSON.parse(r.info||'{}').date
 const dates=layout.map(x=>x.air).filter(Boolean).sort()
 return {...r,type:hg?'hg':'tv',layout,seasonYear:Number(dates[0]?.slice(0,4)||r.year),sameDay:!!date&&dates.filter(x=>x===date).length>1,date}
}
// Read the site's lookup coordinates only, without retaining the media ID,
// account, URL, request headers or the original reference.
function coords(old,unpack){
 try{
  if(!old?.Id||old.Id.length>4096)return null
  const src=unpack(old.Id)
  if(!src?.ref?.startsWith('yunvod/'))return null
  const p=JSON.parse(Buffer.from(src.ref.slice(7),'base64url').toString('utf8'))
  if(p.s!=='default'||!p.v||typeof p.t!=='string'||!/^[-\w.]{1,100}$/.test(p.v)||!/^[-\w.]{1,100}$/.test(p.t)||typeof p.f!=='string'||!/^[^<>?\u0000-\u001f\\/#&=@]{1,100}$/.test(p.f))return null
  return fields({key:p.t,vodId:p.v,flag:p.f})
 }catch{return null}
}
function enabled(agg,x){return agg.ensureDomain('tmdb')?.selection?.enabled?.some(s=>s.source===x.source&&s.key===x.key)}
function sameEpisode(line,ctx){
 const valid=line.items.filter(t=>t.ref)
 if(valid.length!==line.items.length)return null
 if(ctx.en===99999){
   if(ctx.layout.length!==1||valid.length!==1||!/^(合全集|全集完结|全集|全剧集)$/.test(valid[0].name))return null
   return valid[0]
 }
 if(valid.length!==ctx.layout.length||valid.length<2)return null
 let sel=null,end=0
 for(const [j,q] of ctx.layout.entries()){
   const row=String(valid[j].name).normalize('NFKC').replace(/\s/g,'').match(/^第?0*(\d+)(?:[-至~—–]0*(\d+))?集?(?:完结|大结局)?$/)
   if(!row||q.en!==end+1||q.en!==+row[1]||q.hi!==+(row[2]||row[1])||q.hi<q.en)return null
   if(q.en===ctx.en&&q.hi===(ctx.stop||ctx.en))sel=valid[j]
   end=q.hi
 }
 return sel
}
function select(site,x,ctx){
 const d=site?.detail
 if(!d||site.key!==x.key||site.source!==x.source||String(d.vodId)!==x.vodId||!d.name)return
 const lines=d.lines?.filter(l=>l.flag===x.flag&&l.items?.length)
 if(lines?.length!==1)return
 const line=lines[0],type=String(site.data?.list?.[0]?.type_name||'')
 let target
 if(ctx.type==='hg'){
  if(clean(d.name)!==clean(ctx.title)||!clean(d.name)||!/(短剧|短片|微剧|漫剧)/.test(type)||/预告|花絮|解说/.test(type))return
  if(!Number(ctx.year)||!Number(d.year)||Math.abs(Number(d.year)-Number(ctx.year))>1)return
  target=sameEpisode(line,ctx)
 }else if(ctx.type==='movie'){
  if(!type||!/片|电影|动漫|动画|纪录/.test(type)||/短剧|解说|预告/.test(type)||line.items.length!==1||!ctx.year||Number(d.year)!==Number(ctx.year)||clean(d.name)!==clean(ctx.title))return
  if(!match.movieOK({vod_name:d.name,vod_year:d.year,type_name:type},{name:ctx.title,year:ctx.year,found:{}}))return
  if(/预告|花絮|解说|精华|片段|第\d+[期集]|trailer/i.test(line.items[0].name))return
  target=line.items[0]
 }else{
  if(!/剧|动漫|动画|综艺|真人秀|连载|纪录片|记录片/.test(type)||/电影|短剧|预告|片花|解说|剧情片|喜剧片/.test(type))return
  const opts={name:ctx.title,year:ctx.year,sn:ctx.sn,en:ctx.en,date:ctx.date,sameDay:ctx.sameDay,seasonYear:ctx.seasonYear,epName:ctx.ep}
  if(!Number(d.year)||!ctx.seasonYear||Number(d.year)!==Number(ctx.seasonYear)||!match.seasonOK(d.name,d.year,opts))return
  if(line.items.length!==ctx.layout.length||ctx.layout.length<2)return
  const season=match.seasonOf(d.name,d.year,opts)
  const possible=line.items.filter(t=>match.episodeMatch(t.name,opts,season.sn===ctx.sn))
  if(possible.length!==1)return
  target=possible[0]
 }
 if(!target?.ref)return
 const hint=fresh.descriptor(site,d,line,target)
 if(!hint)return
 return {hint,target,via:line.playVia}
}
function find(ctx,id,v){
 const rows=[],now=Date.now()
 const active=ctx.h.prepare("select refs from routes where id=? and ts>?").get(id,now-86400000)
 if(active)for(const r of JSON.parse(active.refs).slice(0,4)){
  const selected=coords(r,ctx.unpack)
  if(selected)rows.push(selected)
 }
 if(v.type==='hg'&&v.en!==99999){
  const range=v.sid+'_s'+v.sn+'_e'
  const similar=ctx.h.prepare("select id,descriptors from catalogue_hint where id>=? and id<? and updated>? order by updated desc limit 3").all(range,range+':',now-7*86400000)
  for(const r of similar){
   if(!r.id.startsWith(range)||r.id===id||r.id.endsWith('_e99999'))continue
   for(const x of JSON.parse(r.descriptors).slice(0,2))if(x.source==='yunvod/default')rows.push(fields(x))
  }
  if(!rows.length){
   for(const r of ctx.h.prepare("select id,refs from routes where id>=? and id<? and ts>? order by ts desc limit 3").all(range,range+':',now-86400000)){
    if(!r.id.startsWith(range)||r.id===id||r.id.endsWith('_e99999'))continue
    const old=coords(JSON.parse(r.refs)[0],ctx.unpack)
    if(old)rows.push(old)
   }
  }
 }
 const keys=new Set()
 return rows.filter(x=>{const k=[x.key,x.vodId,x.flag].join('|');return !keys.has(k)&&enabled(ctx.agg,x)&&keys.add(k)}).slice(0,3)
}
async function recover(ctx,id,budget=1300){
 const v=verified(ctx,id)
 if(!v)return
 const rows=find(ctx,id,v)
 if(!rows.length)return
 const found=[]
 const jobs=rows.map(async (x,rank)=>{
  const ret=await ctx.agg.detail({domain:'tmdb',source:x.source,site:x.key,vodId:x.vodId,pick:'items',detailTimeoutMs:budget})
  if(!ret?.ok||!enabled(ctx.agg,x))throw Error('no detail')
  const site=ret.sites?.[0],sel=select(site,x,v)
  if(!sel)throw Error('unconfirmed')
  const result={Id:ctx.pack(sel.target.ref,sel.via),_site:ctx.hash([site.source,site.key,sel.hint.flag].join('|'))}
  Object.defineProperty(result,'_hint',{value:sel.hint})
  found.push({rank,result})
  return result
 })
 let timer
 try{
  const all=Promise.allSettled(jobs)
  await Promise.race([Promise.any(jobs).catch(()=>null),new Promise(r=>{timer=setTimeout(r,budget);timer.unref()})])
  if(found.length&&found.length<jobs.length)await Promise.race([all,new Promise(r=>setTimeout(r,found.some(x=>x.rank===0)?140:300))])
  // Sibling matching is only a tip. Confirm the requested entry is still
  // verified and its layout is unchanged after awaiting the network.
  if(!found.length)return null
  const curr=verified(ctx,id)
  if(!curr||curr.title!==v.title||curr.year!==v.year||curr.en!==v.en||curr.stop!==v.stop||JSON.stringify(curr.layout)!==JSON.stringify(v.layout))return null
  return found.sort((a,b)=>a.rank-b.rank).map(x=>x.result).filter(x=>enabled(ctx.agg,x._hint))
 }finally{clearTimeout(timer)}
}
module.exports={recover,coords,verified,sameEpisode,select,find}
