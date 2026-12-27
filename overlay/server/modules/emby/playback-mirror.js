// Adapted for Infuse, 2026-12-27. SPDX-License-Identifier: AGPL-3.0-only
'use strict'
const i=require('./instance')
const peers=[18086,18088]
function pair(){
 const a=peers.map(p=>i.list().find(x=>x.port===p))
 const user=process.env.MB_MIRROR_USER
 if(!user||a.some(x=>!x)||a[0].id===a[1].id)return null
 // Two dedicated single-user instances must match the explicitly configured user.
 for(const inst of a){
  const rows=i.dbOf(inst).prepare('select id,username from accounts limit 2').all()
  if(rows.length!==1||Number(rows[0].id)!==1||rows[0].username!==user)return null
 }
 return a
}
const cols=['account_id','item_id','position_ticks','runtime_ticks','played','play_count','series_id','season','episode','updated_at','hidden']
function store(d,row){
 d.prepare('insert into playback ('+cols.join(',')+') values ('+cols.map(()=>'?').join(',')+') on conflict(account_id,item_id) do update set '+cols.slice(2).map(c=>c+'=excluded.'+c).join(',')+' where excluded.updated_at>=playback.updated_at').run(...cols.map(c=>row[c]))
}
function merge(){
 const a=pair();if(!a)return
 const ds=a.map(x=>i.dbOf(x))
 if(!ds.every(d=>d.prepare('select 1 from accounts where id=1').get()))return
 const unique=new Map()
 for(const d of ds)for(const r of d.prepare('select * from playback where account_id=1').all()){
 const prev=unique.get(r.item_id)
 if(!prev||prev.updated_at<r.updated_at)unique.set(r.item_id,r)
 }
 for(const d of ds){d.exec("begin immediate");try{for(const r of unique.values())store(d,r);d.exec("commit")}catch(e){d.exec("rollback");throw e}}
 return unique.size
}
function copy(fn){
 return function(account,id,...rest){
 const out=fn(account,id,...rest)
 const here=i.current()
 if(Number(account)!==1||!peers.includes(here?.port))return out
 try{
 const a=pair();if(!a||!a.some(x=>x.id===here.id))return out
 const target=i.dbOf(a.find(x=>x.id!==here.id)),source=i.dbOf(here)
 const row=source.prepare("select * from playback where account_id=1 and item_id=?").get(id)
 if(row&&target.prepare("select 1 from accounts where id=1").get()){
 if(fn.name==='setHidden'){row.updated_at=new Date().toISOString();source.prepare('update playback set updated_at=? where account_id=1 and item_id=?').run(row.updated_at,id)}
 store(target,row)
 }
 }catch(e){console.warn('playback mirror',e.code)}
 return out
 }
}
module.exports={copy,merge}
