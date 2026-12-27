// Adapted for Infuse, 2026-12-27. SPDX-License-Identifier: AGPL-3.0-only
'use strict'
const {DatabaseSync}=require('node:sqlite'),fs=require('fs')
const root=require('./local-data')('vod-audit/dual-v2/'),path=root+'series.sqlite'
let conn
function db(){
 if(conn)return conn
 fs.closeSync(fs.openSync(path,'a',0o600))
 const d=new DatabaseSync(path,{timeout:5000})
 d.exec("pragma busy_timeout=5000; pragma journal_mode=WAL;pragma synchronous=NORMAL;"+
 "create table if not exists shows(id text primary key,title text,cat text,kind text,meta text,priority integer default 0,due integer default 0,lease integer default 0,fails integer default 0,reason text,checked integer default 0,seed text,seasonPos integer default 0);"+
 "create index if not exists showq on shows(priority desc,due);"+
 "create table if not exists episodes(id text primary key,sid text,sn integer,en integer,stop integer,title text,season text,info text,ok integer default 0,due integer default 0,lease integer default 0,priority integer default 0,checked integer default 0,added integer default 0,reason text,fails integer default 0,duration integer default 0);"+
 "create index if not exists seq on episodes(sid,ok,sn,en);create index if not exists epq on episodes(priority desc,due);create index if not exists latest on episodes(ok,added);")
 conn=d;return d
}
const query=(q,...a)=>db().prepare(q).all(...a),one=(q,...a)=>db().prepare(q).get(...a),run=(q,...a)=>db().prepare(q).run(...a)
const good='三段通过'
const kinds={drama:'已验证电视剧',variety:'已验证综艺',hongguo:'已验证红果'}
function classify(id,cat,genres=[]){return id.startsWith('hongguo_')?'hongguo':/综艺|真人秀|脱口秀|访谈|Reality|Talk Show|Talk$/i.test([cat,...genres].join(' '))?'variety':'drama'}
function queue(id,title,cat='',p=0,seed=null){
 if(!/^(tmdb|hongguo)_\d+_tv$/.test(id)||!title)return
 const now=Date.now()
 run("insert into shows(id,title,cat,kind,priority,seed) values(?,?,?,?,?,?) on conflict(id) do update set priority=max(priority,excluded.priority),due=case when excluded.priority>0 and checked<? then min(due,?) else due end,cat=case when excluded.cat like '%综艺%' then excluded.cat else cat end,seed=coalesce(seed,excluded.seed) where excluded.priority>0 or excluded.seed is not null or excluded.cat like '%综艺%'",id,title,cat,classify(id,cat),p,seed&&JSON.stringify(seed),now-600000,now)
}
function enqueue(rows,term){
 const hits=rows.filter(x=>x.type==='tv'&&x.row?.title).sort((a,b)=>Number(b.row.title===term)-Number(a.row.title===term))
 for(const [n,{row:r}] of hits.entries()){
 const sid=r.domain+'_'+r.entryId+'_tv';queue(sid,r.title,'搜索',n<4?(r.title===term?100:25-n):0)
 if(r.title===term||n===0)run('update episodes set priority=max(priority,82),due=min(due,?) where id in (select id from episodes where sid=? and ok=0 and checked<? and reason is not \'分集方式变更\' order by sn,en limit 3)',Date.now(),sid,Date.now()-600000)
 }
}
function record(id,status,duration=0){
 const r=one('select * from episodes where id=?',id);if(!r)return
 if(r.reason==='分集方式变更')return
 const win=status===good,fail=win?0:r.fails+1,keep=win||r.ok&&fail<2,now=Date.now()
 run("update episodes set ok=?,due=?,lease=0,priority=0,checked=?,added=?,reason=?,fails=?,duration=? where id=?",+!!keep,now+(win?604800000:Math.min(259200000,900000*4**Math.min(fail-1,5))),now,keep?(r.added||now):0,status,fail,win?duration:r.duration,id)
}
function put(sid,sn,en,stop,title,season,info,p){
 const id=sid+'_s'+sn+'_e'+en
 run("insert into episodes(id,sid,sn,en,stop,title,season,info,priority) values(?,?,?,?,?,?,?,?,?) on conflict(id) do update set title=excluded.title,season=excluded.season,stop=excluded.stop,info=excluded.info,priority=case when checked=0 then max(priority,excluded.priority) else priority end",id,sid,sn,en,stop||null,title,season,JSON.stringify(info),p)
 return id
}
function retryShow(id,reason){
 run('update shows set lease=0,priority=0,checked=?,fails=fails+1,reason=?,due=?+min(259200000,1800000*(1<<min(fails,7))) where id=?',Date.now(),reason,Date.now(),id)
}
async function expand(x){
 const service=require('./service'),mb=require('./meta-bridge'),[domain,entryId]=x.id.split('_'),hg=domain==='hongguo'
 let meta
 try{
 const item=await mb.lookup({type:'tv',domain,entryId,rich:true,withSeasons:true})
 if(!item.ok||!item.item)throw Error('元数据暂缺')
 const o=item.item
 meta={title:o.title||x.title,year:o.year,overview:o.overview,genres:o.genres,rating:o.communityRating,poster:mb.imageUrlOf(domain,'w500',o.posterPath),backdrop:mb.imageUrlOf(domain,'w780',o.backdropPath)}
 const kind=classify(x.id,x.cat,o.genres)
 const seasons=(o.seasons||[]).filter(y=>y.seasonNumber>0).sort((a,b)=>a.seasonNumber-b.seasonNumber)
 if(!seasons.length)throw Error('无季')
 const pos=x.seasonPos%seasons.length,sn=seasons[pos].seasonNumber
 const result=await service.getEpisodes(x.id,x.id+'_s'+sn)
 const eps=result.body?.Items||[]
 const now=Date.now(),seed=JSON.parse(x.seed||'null')
 if(!eps.length||eps.some(e=>e.publicOnly)||hg&&!eps.some(e=>e.indexedSources||e.bundleOnly)){
 if(hg&&eps.some(e=>e.publicOnly))run("update episodes set due=min(due,?) where sid=? and ok=1",now,x.id)
 throw Error(eps.length?'仅公开集或待核实':'无分集')
 }
 const current=new Set(),played=process.env.MB_FOLLOW!=='1'?[]:require('./instance').dbOf().prepare('select item_id from playback where series_id=? and account_id=1').all(x.id)
 db().exec('begin immediate')
 try{
 for(const [n,e] of eps.entries()){
 const en=e.bundleOnly||e.Id.endsWith('_e99999')?99999:e.IndexNumber
 if(!Number.isInteger(en)||en<1)continue
 const p=played.some(y=>y.item_id===e.Id)?90:x.priority>=90&&n<3?85-n:n===0?35:n===1||n===eps.length-1?12:1
 const id=put(x.id,sn,en,e.IndexNumberEnd,e.Name,e.SeasonName||'第 '+sn+' 季',{year:e.ProductionYear,date:e.PremiereDate,overview:e.Overview,runtime:e.RunTimeTicks},p)
 current.add(id)
 if(hg){
 // Re-enable retired IDs only after a fresh check. Do not reuse a stale duration.
 run("update episodes set ok=0,checked=0,due=0,reason=null,priority=max(priority,?),duration=0,fails=0 where id=? and reason='分集方式变更'",p,id)
 if(en===99999)run("update episodes set due=0,priority=max(priority,35) where id=? and checked=0",id)
 }
 if(n===0&&pos===0&&seed?.ep===e.Name&&!hg&&!one("select checked from episodes where id=?",id).checked)record(id,good,seed.duration)
 }
 if(hg&&current.size){
 const switched=one("select 1 from episodes where sid=? and sn=? and en=99999 and ok=1",x.id,sn)&&!current.has(x.id+'_s'+sn+'_e99999')
 if(switched)run("update episodes set priority=max(priority,86),due=0 where sid=? and sn=? and en in (1,2) and ok=0",x.id,sn)
 for(const r of query('select id from episodes where sid=? and sn=?',x.id,sn)){
 if(!current.has(r.id))run("update episodes set ok=0,reason='分集方式变更',priority=0,due=? where id=?",now+259200000,r.id)
 }
 }
 const more=pos+1<seasons.length
 run("update shows set meta=?,kind=?,priority=?,seasonPos=?,due=?,lease=0,checked=?,fails=0,reason='已取得分集',seed=null where id=?",JSON.stringify(meta),kind,more?5:0,more?pos+1:0,now+(more?5000:43200000),now,x.id)
 db().exec('commit')
 }catch(e){db().exec('rollback');throw e}
 }catch(e){retryShow(x.id,['元数据暂缺','无季','无分集','仅公开集或待核实'].includes(e.message)?e.message:'刷新失败 '+e.name)}
}
module.exports={db,query,one,run,queue,enqueue,record,expand,kinds,retryShow}
