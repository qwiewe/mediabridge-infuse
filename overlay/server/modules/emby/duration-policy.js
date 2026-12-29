// Adapted for Infuse, 2026-12-29. SPDX-License-Identifier: AGPL-3.0-only
'use strict'
// Usual differences between theatrical, streaming and special editions
// should not count as an error. No guess when duration is unknown.
function mismatch(type,expected,actual){
 if(!Number.isFinite(expected)||!Number.isFinite(actual)||expected<=0||actual<=0)return false
 const film=type==='movie'
 if(film&&expected<30*60||!film&&expected<10*60)return false
 if(Math.abs(actual-expected)<(film?15:7)*60)return false
 if(film)return actual<expected*.75||actual>expected*1.30
 return actual<expected*.60||actual>expected*1.65
}
function seconds(text){
 const ds=Array.from(text.matchAll(/^#EXTINF:([0-9.]+)/gm),x=>Number(x[1]))
 if(!ds.length||ds.some(d=>!Number.isFinite(d)||d<=0))return 0
 return ds.reduce((a,b)=>a+b,0)
}
function expected(db,id,ticks){
 if(!/^tmdb_\d+_(movie|tv_s\d+_e\d+)$/.test(id))return 0
 const now=Date.now()
 // Store only the provider's duration; never overwrite it with a candidate's duration.
 if(!ready.has(db)){
  db.exec('create table if not exists expected_runtime (id text primary key,secs int,ts int)')
  ready.add(db)
 }
 const n=Math.round(Number(ticks)/1e7)
 if(Number.isFinite(n)&&n>0&&n<48*3600){
  db.prepare('insert or replace into expected_runtime values(?,?,?)').run(id,n,now)
  return n
 }
 return db.prepare('select secs from expected_runtime where id=? and ts>?').get(id,now-30*86400000)?.secs||0
}
const ready=new WeakSet()
module.exports={mismatch,seconds,expected}
