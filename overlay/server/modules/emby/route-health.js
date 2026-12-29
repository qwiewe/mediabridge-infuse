// Adapted for Infuse, 2026-12-29. SPDX-License-Identifier: AGPL-3.0-only
'use strict'
// Store only opaque plugin refs, never resolved URLs, authentication headers or segments.
const fs=require('node:fs'),{DatabaseSync}=require('node:sqlite')
const hash=x=>require('node:crypto').createHash('sha256').update(String(x)).digest('hex').slice(0,24)
const file=require('./local-data')('vod-audit/route-health.sqlite')
const hour=3600000
let db,cleanup=0,warn=0
function open(){
 if(db)return db
 fs.closeSync(fs.openSync(file,'a',0o600))
 const d=new DatabaseSync(file,{timeout:250})
 d.exec(`pragma busy_timeout=250;pragma journal_mode=WAL;pragma synchronous=NORMAL;
 create table if not exists health (id text,k text,ms int,n int,bad int,until int,ts int,why text,primary key(id,k));
 create index if not exists age on health(ts);
 create table if not exists routes (id text primary key,refs text,ts int);
 create table if not exists state (k text primary key,v int)`)
 db=d;return d
}
function safe(fn,otherwise){
 try{return fn(open())}catch(e){if(Date.now()>warn){console.warn('route health fallback',e.code||e.name);warn=Date.now()+60000}return otherwise}
}
function sample(id,key,ms,why='',site=''){
 const now=Date.now()
 safe(d=>{
 if(now>cleanup){
 cleanup=now+hour
 d.prepare('delete from routes where ts<?').run(now-24*hour)
 d.prepare('delete from health where ts<?').run(now-7*24*hour)
 }
 const put=d.prepare('insert or replace into health values(?,?,?,?,?,?,?,?)')
 const read=d.prepare('select * from health where id=? and k=?')
 for(const [a,k] of [[id,key],...(site?[['@',site]]:[])]){
 const old=read.get(a,k),ok=!why,global=a==='@'
 const recent=old&&now-old.ts<12*hour
 const prev=recent?old.ms:0
 const avg=ok?Math.round(prev?prev*0.55+ms*0.45:ms):prev
 const bad=ok?0:Math.min(6,1+(recent?old.bad:0))
 const wait=global||ok?0:Math.min(hour,(/http404|http403|not-playlist|runtime|audio/.test(why)?1800000:/oversize|format|large|时间轴异常|无视频/.test(why)?600000:90000)*2**(bad-1))
 put.run(a,k,avg,Math.min(1000,(recent?old.n:0)+Number(ok)),bad,wait?now+wait:0,now,why)
 }
 })
}
function order(id,rows,audit=false){
 return safe(d=>{
 const now=Date.now()
 const query=d.prepare('select * from health where id=? and k=?')
 const result=rows.map((m,j)=>{
 const r=query.get(id,hash(m.Id)),site=m._site&&query.get('@',m._site)
 const trust=r&&r.n&&r.ts>now-12*hour
 const speed=trust?r.ms:site?.n&&site.ts>now-2*hour?site.ms+1000:5200
 const score=speed+(r?.bad||0)*2300+Math.min(4,site&&site.ts>now-hour?site.bad:0)*900+(trust?-1900:0)+j*12
 return {m,score,cold:r?.until>now}
 }).sort((a,b)=>a.score-b.score)
 const hot=result.filter(x=>!x.cold).map(x=>x.m),cold=result.filter(x=>x.cold).map(x=>x.m)
 // Cooldown affects this item only. Never lose the last possible source.
 return {hot:audit||!hot.length?[...hot,...cold]:hot,cold:audit||!hot.length?[]:cold}
 },{hot:rows,cold:[]})
}
function remember(id,rows,best,full=true){
 if(!best||!rows?.length)return
 if(full&&rows.some(x=>x._hint))safe(d=>require('./fast-route').save(d,id,rows,best,hash))
 const refs=rows.filter(x=>x.Id?.startsWith('mbp:')&&x.Id.length<=4096)
 .map(x=>({Id:x.Id,_site:x._site||''})).sort((a,b)=>Number(hash(b.Id)===best)-Number(hash(a.Id)===best)).slice(0,10)
 if(!refs.length||hash(refs[0].Id)!==best)return
 safe(d=>d.prepare("insert or replace into routes values(?,?,?)").run(id,JSON.stringify(refs),Date.now()))
}
function recall(id){
 return safe(d=>{const row=d.prepare('select refs from routes where id=? and ts>?').get(id,Date.now()-12*hour)
 return row?JSON.parse(row.refs):null},null)
}
function prioritize(ms=18000){
 const t=Date.now()+ms
 safe(d=>d.prepare("insert into state values('live',?) on conflict(k) do update set v=max(v,excluded.v)").run(t))
}
function playing(){return safe(d=>d.prepare("select v from state where k='live'").get()?.v>Date.now(),false)}
module.exports={open,hash,sample,order,remember,recall,prioritize,playing}
