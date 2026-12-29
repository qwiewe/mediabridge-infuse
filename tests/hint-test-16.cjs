'use strict'
const assert=require('node:assert/strict'),db=new(require('node:sqlite').DatabaseSync)(':memory:'),R=require('../server/modules/emby/fast-route')
const id='sample',site={key:'alt',source:'yunvod/default'},t={index:8,name:'第08集',ref:'yunvod/sample-reference'},line={flag:'HD',episodeCount:12,playVia:'client',items:[t]}
const det={name:'示例 第二季',year:'2021',vodId:'123',lines:[line]}
let a={...site,detail:det}
let allow=[site]
const agg={ensureDomain:()=>({selection:{enabled:allow}}),detail:async o=>({ok:true,sites:[a]})}
const pack=(t,v)=>t+v
const h=x=>x
const hint=R.descriptor(site,det,line,t)
assert(hint)
const rows=[{Id:'test',_hint:hint}]
R.save(db,id,rows,'test',h)
const get=()=>R.reuse(db,id,agg,pack,h)
;(async()=>{
 const raw=db.prepare('select descriptors from catalogue_hint where id=?').get(id).descriptors
 assert(!raw.includes('sample-reference'))
 assert(!raw.includes('http'))
 assert.equal((await get())[0].Id,t.ref+'client')
 const other={...site,key:'other'}
 const slow={...hint,key:'other'}
 allow=[site,other]
 R.save(db,id,[...rows,{Id:'slow',_hint:slow}],'test',h)
 const testAgg={...agg,detail:o=>o.site==='other'?new Promise(resolve=>setTimeout(()=>resolve({ok:false}),500)):agg.detail(o)}
 const time=Date.now()
 assert((await R.reuse(db,id,testAgg,pack,h))?.length===1)
 assert(Date.now()-time<350)
 R.save(db,id,rows,'test',h)
 allow=[];assert.equal(await get(),null);allow=[site]
 for(const diff of [{name:'同名外传'},{year:'2023'},{vodId:'222'},{lines:[]},{lines:[line,line]},{lines:[{...line,items:[t,t]}]},{lines:[{...line,items:[{...t,index:3}]}]},{lines:[{...line,items:[{...t,name:'第07集'}]}]},{lines:[{...line,episodeCount:11}]}]){
  a={...site,detail:{...det,...diff}};assert.equal(await get(),null)
 }
 a={...site,detail:det}
 db.prepare('update catalogue_hint set updated=0').run();assert.equal(await get(),null)
 R.forget(db,id);assert.equal(db.prepare('select count(*) n from catalogue_hint').get().n,0)
 assert(!R.descriptor(site,det,line,{...t,name:'https://example.invalid'}))
 console.log('PASS stable route reuse, site removal, duplicate/changed items, expiry, URL exclusion')
})().finally(()=>db.close()).catch(e=>{console.error(e);process.exitCode=1})
