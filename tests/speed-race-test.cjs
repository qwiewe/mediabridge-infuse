'use strict'
const A=require('node:assert/strict'),fs=require('node:fs')
const src=fs.readFileSync(require('path').join(__dirname,'../server/modules/emby/routes.js'),'utf8')
const begin=src.indexOf('  function eligibleForIndex('),end=src.indexOf('  async function prepare(',begin)
A(begin>0&&end>begin)
let eligible=false,started=[]
const mock={open:()=>({prepare:()=>({get:()=>eligible})}),one:()=>eligible}
const fn=new Function('require','indexed','console',src.slice(begin,end)+';return ensureIndex')(()=>mock,{begin:(out,p)=>{started.push(p);out.playlist.indexTask=Promise.resolve(null)}},{log(){}})
const use=()=>({playlist:{pinned:new Map(),preparingPreview:true}})
const flags=['started','byteMap','indexStarted','indexBroken','indexTask']
for(const id of ['tmdb_1_movie','tmdb_11_tv_s2_e4','hongguo_12_tv_s1_e33']){
  started=[];const entry=use()
  eligible=false;fn(entry,18086,id,false);A.equal(started.length,0)
  eligible=true;fn(entry,18086,id,true);A.deepEqual(started,[18086]);A.equal(entry.playlist.preparingPreview,false)
  fn(entry,18086,id,true);A.equal(started.length,1)
  for(const f of flags){const v=use();v.playlist[f]=true;fn(v,18086,id,true)}
  for(const v of [{indexDecision:null},{contentType:'ts'},{pinned:null}]){const t=use();Object.assign(t.playlist,v);fn(t,18086,id,true)}
  fn(use(),1234,id,true);fn({...use(),unstable:true},18088,id,true)
  A.equal(started.length,1)
  fn(use(),18088,id,true);A.equal(started.length,2)
}
console.log('PASS verified publication race, no container switches after initial bytes, detached search and both ports')
