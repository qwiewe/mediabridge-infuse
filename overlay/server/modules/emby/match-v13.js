// Adapted for Infuse, 2026-12-29. SPDX-License-Identifier: AGPL-3.0-only
'use strict'
// Only query sites that the user enabled in the existing template.
// Playable refs always come from the normal source adapter.
const norm = s => String(s || '').normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]/gu, '')
const clean = s => String(s || '').normalize('NFKC').trim().replace(/\s*\((?:19|20)\d\d\)\s*$/, '').trim()
const excluded = s => /预告|解说|花絮|片花|幕后|剪辑|精选片段|抢先看|幕后特辑|短评|trailer|teaser/i.test(s)
const yearOf = s => Number(String(s || '').slice(0,4)) || 0
function number(s) {
  if (/^\d+$/.test(s)) return Number(s)
  const digit = c => '零一二三四五六七八九'.indexOf(c)
  if (/^[一二三四五六七八九]?十[一二三四五六七八九]?$/.test(s)) {
    const [l,r]=s.split('十')
    return (l ? digit(l) : 1)*10+(r ? digit(r) : 0)
  }
  return s.length===1?digit(s):-1
}
function showName(s) {
  const text=clean(s)
  const m=text.match(/(?:第\s*([一二三四五六七八九十\d]+)\s*季|(?:season\s*|\bS)(\d{1,2}))\s*$/i)
  return m ? {base:norm(text.slice(0,m.index)),sn:number(m[1]||m[2])} : {base:norm(text),sn:null}
}
function episodeMatch(label, o, declared) {
  const t=clean(label).replace(/[\s()]/g,'')
  if (!t||excluded(t)||/精编|加更|特辑|超前|纯享|彩蛋|先导|番外|会员版|特别版/.test(t)) return false
  const ep=String(o.epName||'').normalize('NFKC').replace(/[\s()]/g,'')
  const sub=ep.match(/^第0*(\d+)期([上中下]?)/)
  const half=sub?.[2]||''
  const date=String(o.date||'').slice(0,10).replace(/-/g,'')
  const day=t.replace(/[-.年月日\/]/g,'').match(/^第?((?:19|20)\d{6})期?(?:第0*(\d+)期)?([上中下]?)$/)
  if(day) return !o.sameDay && day[1]===date && day[3]===half && (!day[2]||+day[2]===+(sub?.[1]||o.en))
  const code=t.match(/^(?:S(\d+)E|第(\d+)季第?)(\d+)(?:集|期|话)?(?:完结|大结局)?$/i)
  if(code)return +(code[1]||code[2])===o.sn && +code[3]===o.en && !half
  if(!declared && o.sn>1)return false
  const numeric=t.match(/^(?:第|EP?)?0*(\d{1,4})(集|期|话)?([上中下]?)(?:完结|大结局)?$/i)
  if(!numeric)return false
  return +numeric[1]===Number(numeric[2]==='期'&&sub?sub[1]:o.en) && numeric[3]===half
}
function seasonOf(s,year,o) {
  let text=clean(s).replace(/[(]?(?:英语|日语|国语|粤语|韩语|原声)(?:版)?[)]?$/,'').trim()
  const row=showName(text)
  if(row.sn!==null||o.sn<2||!o.seasonYear||+year!==+o.seasonYear||/\d$/.test(norm(o.name)))return row
  // Bare suffixes can also mean a sequel. Require a real TV category,
  // exact year, intact base title and matching season length below.
  if(norm(text)===norm(o.name)+o.sn)return {base:norm(o.name),sn:o.sn,numeric:true}
  return row
}
function seasonOK(s,year,o){
  if(excluded(s))return false
  const row=seasonOf(s,year,o)
  if(!row.base||row.base!==norm(o.name)||row.sn!==null&&row.sn!==o.sn)return false
  const y=yearOf(year)
  if(y&&o.seasonYear&&Math.abs(y-o.seasonYear)>1 && !(row.sn===o.sn && y===yearOf(o.year)))return false
  return true
}
const movieForm=s=>norm(clean(s).replace(/(?:\s*\(?(?:国语|国配|普通话|英语|原声|粤语|双语)(?:版)?\)?)$/,''))
function numbered(s) {
  const m=clean(s).match(/^(.{2,}?)\s*(\d{1,2})?\s*[:：]\s*(.{3,})$/)
  return m&&[norm(m[1]),m[2],norm(m[3])]
}
function alias(a,b) {
  if(movieForm(a) && movieForm(a)===movieForm(b))return true
  const u=numbered(a),v=numbered(b)
  return !!(u&&v&&u[0]===v[0]&&u[2]===v[2]&&!!u[1]!==!!v[1])
}
function withoutYear(name,year){
 const t=clean(name).replace(/\s*[(]?(?:英语|国语|普通话|原声|国配|粤语|双语)(?:版)?[)]?$/,'').trim()
 if(!/^(?:19|20)\d\d$/.test(String(year))||t.length<6||!t.endsWith(String(year)))return t
 return t.slice(0,-4).trim()
}
function movieOK(v,o) {
  if(!v?.vod_name||excluded(v.vod_name+' '+v.type_name)||/短剧|综艺|电视剧|连续剧|剧集|美剧|韩剧|国产剧|日剧|海外剧/.test(v.type_name||'')) return false
  if(!o.year||!yearOf(v.vod_year)||Math.abs(yearOf(v.vod_year)-Number(o.year))>1)return false
  const y=yearOf(v.vod_year),name=withoutYear(v.vod_name,y)
  const title=movieForm(o.name),other=movieForm(name),standaloneTitle=movieForm(v.vod_name)
  const exact=title===standaloneTitle||title===other
  if(!title||!other)return false
  const tail=clean(o.name).match(/^(.{2,})[:：](.{3,})$/)
  const sameSubtitle=tail&&norm(tail[1])===other
  const expanded=title.length>=10 && other.endsWith(title) && other.length-title.length<=3 && !/\d/.test(other.slice(0,-title.length))
  if(!alias(o.name,name)&&!exact&&!sameSubtitle&&!expanded)return false
  const raw=String(v.vod_duration||'').trim()
  const time=raw.match(/^(\d+):(\d+):\d+/), minutes=time?60*+time[1]+ +time[2]:Number(raw.match(/^(\d+)\s*(?:分钟|min)/i)?.[1]||0)
  const runtime=o.found?.RunTimeTicks/6e8
  if(minutes&&runtime&&Math.abs(minutes-runtime)>Math.max(8,runtime*.12))return false
  const cast=new Set(String(v.vod_actor||'').split(/[,，、;/]/).map(norm).filter(Boolean))
  const crew=new Set(String(v.vod_director||'').split(/[,，、;/]/).map(norm).filter(Boolean))
  const people=o.found?.People||[]
  const same=type=>new Set(people.filter(x=>x.Type===type).map(x=>norm(x.Name)).filter(n=>n.length>=2&&(type==='Actor'?cast:crew).has(n))).size
  const desc=norm(o.found?.Overview), intro=norm(String(v.vod_content||'').replace(/<[^>]*>/g,''))
  let overlap=false
  for(let j=0;j+15<=Math.min(140,desc.length);j+=4)if(intro.includes(desc.slice(j,j+15))){overlap=true;break}
  if((expanded||sameSubtitle)&&!exact && y!==Number(o.year))return false
  return (exact&&yearOf(v.vod_year)===Number(o.year))||same('Actor')>=2||same('Director')>0&&same('Actor')>0||overlap||
    exact&&same('Director')>0&&minutes&&Math.abs(minutes-runtime)<=3
}
const memo=new Map()
async function search(agg,name){
 const dom=agg.ensureDomain('tmdb')
 if(dom.error)return []
 const key=JSON.stringify([name,dom.selection,dom.params.lineFilter])
 const prior=memo.get(key)
 if(prior?.until>Date.now())return prior.job
 const job=(async()=>{
   const {sources,sites}=await agg.loadSites()
   const list=agg.selectSites(sites,dom.selection).filter(x=>x.source==='yunvod/default')
   if(!list.length)return []
   const result=await agg.aggregateSearch(sources,list,{wd:name,params:dom.params,timeoutMs:4500,concurrency:3})
   return result.sites.flatMap(site=>(site.data?.list||[]).map(v=>{
     const {vod_name,vod_id,vod_year,type_name,vod_actor,vod_director,vod_duration,vod_content}=v
     return {vod_name,vod_id,vod_year,type_name,vod_actor,vod_director,vod_duration,vod_content:String(vod_content||'').slice(0,1500),source:site.source,site:site.key}
   }))
 })().catch(()=>[])
 if(memo.size>=48)memo.delete(memo.keys().next().value)
 memo.set(key,{job,until:Date.now()+90000})
 const rows=await job
 if(!rows.length)memo.delete(key)
 return rows
}
async function extra(agg,o,known=[]) {
 const movie=o.type==='movie',seen=new Set(known.filter(x=>x.detail).map(x=>x.key+'|'+x.detail.vodId))
 if(!o.name||o.name.length>120||!movie&&(!o.sn||!o.en))return []
 const safe=v=>movie?movieOK(v,o):seasonOK(v.vod_name,v.vod_year,o)&&!excluded(v.type_name)&&!/(电影|短剧|预告|解说|剧情片|喜剧片|动作片|纪录片解说|伦理片)/.test(v.type_name||'')
 const rows=(await search(agg,o.name)).filter(v=>v.vod_id&&safe(v)&&!seen.has(v.site+'|'+v.vod_id))
 if(!movie)rows.sort((a,b)=>Number(showName(b.vod_name).sn===o.sn)-Number(showName(a.vod_name).sn===o.sn))
 const candidates=[],counts=new Map()
 for(const v of rows){
   const key=v.site+'|'+v.vod_id
   if(seen.has(key)||(counts.get(v.site)||0)>=2)continue
   seen.add(key);counts.set(v.site,(counts.get(v.site)||0)+1);candidates.push(v)
   if(candidates.length>=8)break
 }
 const out=[]
 let j=0
 async function load(){
  while(j<candidates.length){
   const v=candidates[j++]
   try{
    const res=await agg.detail({domain:'tmdb',source:v.source,site:v.site,vodId:String(v.vod_id),pick:'items',detailTimeoutMs:4200})
    const x=res?.sites?.[0],d=x?.detail
    if(!res?.ok||!d||!d.name||!safe(x.data?.list?.[0]||{...v,vod_name:d.name,vod_year:d.year}))continue
    if(clean(v.vod_name)!==clean(d.name)||String(v.vod_year||'')!==String(d.year||''))continue
    const lines=[]
    for(const l of d.lines||[]){
     const items=(l.items||[]).filter(t=>t.ref&&!excluded(t.name))
     if(movie){
       if(items.length>0&&items.length<=3&&items.every(t=>!/(第\d+[集期]|S\d+E\d+|正片片段|^\d+集$)/i.test(t.name)))lines.push({...l,target:items[0],items})
     }else{
       const season=seasonOf(d.name,d.year,o)
       if(season.numeric&&(!/剧|综艺|动画|动漫|真人秀|连载/.test(v.type_name)||o.total<2||items.length!==o.total))continue
       const matches=items.filter(t=>episodeMatch(t.name,o,season.sn===o.sn))
       if(matches.length===1)lines.push({...l,items:matches,target:matches[0]})
     }
    }
    if(lines.length)out.push({...x,detail:{...d,lines},variants:[]})
   }catch{}
  }
 }
 await Promise.all([load(),load(),load()])
 return out
}
function chineseTitles(data,map={}) {
 const names=(Array.isArray(data?.titles)?data.titles:[]).concat(Array.isArray(data?.results)?data.results:[])
 const region=['CN','SG','HK','TW','MO']
 return [...new Set(names.filter(x=>x&&region.includes(x.iso_3166_1)&&/[\u3400-\u9fff]/.test(x.title)&&x.title.length<=90)
   .sort((a,b)=>region.indexOf(a.iso_3166_1)-region.indexOf(b.iso_3166_1))
   .map(x=>Array.from(x.title,c=>map[c]||c).join('').trim()).filter(Boolean))]
}
const translations=new Map()
async function localized(type,id,name) {
 if(!/^(?:movie|tv)$/.test(type)||!/^\d+$/.test(id)||/[\u3400-\u9fff]/.test(name))return name
 const key=type+id,last=translations.get(key)
 if(last?.until>Date.now())return last.title||name
 try{
   const result=await require('./meta').call('tmdb','get',{path:'/'+type+'/'+id+'/alternative_titles'},{timeoutMs:2800})
   if(result?.value?.ok){
    const title=chineseTitles(result.value.body,require('./t2s.json'))[0]
    if(translations.size>=512)translations.delete(translations.keys().next().value)
    translations.set(key,{title,until:Date.now()+21600000})
    return title||name
   }
 }catch{}
 return name
}
module.exports={extra,episodeMatch,seasonOK,movieOK,alias,showName,seasonOf,chineseTitles,localized}
