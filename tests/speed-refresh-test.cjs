const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os')
const tmp=fs.mkdtempSync(os.tmpdir()+'/speed-refresh-')
process.env.DATA_DIR=tmp
const base='../server/modules/emby/'
const svc=require(base+'service'),i=require(base+'instance'),m=require(base+'movie-index'),h=require(base+'route-health'),catalog=require(base+'speed-catalog'),meta=require(base+'meta-bridge'),agg=require('../server/modules/agg/api'),k=require('../server/modules/agg/stream')
const b=Buffer.alloc(188*150)
for(let j=0;j<b.length;j+=188)b[j]=71
require.cache[require.resolve(base+'segment-cache')]={exports:async()=>b}
meta.parseItemId=id=>({domain:'tmdb',type:'movie',shape:'movie',entryId:id.split('_')[1],episode:null,season:null})
const id='tmdb_11_movie',first={s:'default',t:'site',v:'55',i:0,f:'demo'}
const tag=e=>'yunvod/'+Buffer.from(JSON.stringify({...first,e})).toString('base64url')
const dead=svc.mbpSourceId(tag('expired'),'client'),fresh=tag('fresh')
const t={ref:fresh,name:'正片',index:1}
const source='yunvod/default',key='site'
agg.ensureDomain=()=>({selection:{enabled:[{key,source}]}})
agg.detail=async o=>{
 assert.equal(o.vodId,'55')
 return {ok:true,sites:[{key,source,data:{list:[{type_name:'动作片'}]},detail:{name:'示范节目',vodId:'55',year:'2020',lines:[{flag:'demo',playVia:'client',episodeCount:1,items:[t]}]}}]}
}
let fetched=0
agg.play=async({ref})=>{assert.equal(ref,fresh);fetched++;return {ok:true,play:{urls:['https://example.invalid/valid.m3u8'],header:{}}}}
k.fetchPlaylist=async url=>({url,text:'#EXTM3U\n#EXTINF:6,\na.ts\n#EXTINF:6,\nb.ts\n#EXT-X-ENDLIST\n'})
k.relayPlaylist=text=>({text:text.replace(/[ab]\.ts/g,'http://127.0.0.1:18086/api/emby/hls/shape/segment.ts'),count:2})
const req={socket:{localPort:18086},headers:{host:'127.0.0.1:18086','user-agent':'Infuse-Direct'},url:'/videos/stream'}
;(async()=>{
 const demo=await i.add({name:'demo',port:18086})
 await i.runWith(demo,async()=>{
  m.request([{id,title:'示范节目',year:2020,type:'movie'}],'示范节目');m.record({id,status:'三段通过'})
  h.open().prepare('insert or replace into routes values(?,?,?)').run(id,JSON.stringify([{Id:dead}]),Date.now()-13*3600000)
  assert(!h.recall(id))
  const out=await svc.resolveStream(id,id,req)
  assert.equal(out.status,200);assert(out.playlist);assert.equal(fetched,1)
  const saved=h.recall(id);assert.equal(svc.parseMbpSourceId(saved[0].Id).ref,fresh)
  const x=JSON.parse(h.open().prepare('select descriptors from catalogue_hint where id=?').get(id).descriptors)[0]
  assert.equal(x.name,'示范节目');assert(!JSON.stringify(x).includes('expired'))
  console.log('PASS expired route revalidation via normal playback and refreshed media ref')
 })
})().finally(()=>{i.closeAll();fs.rmSync(tmp,{recursive:true,force:true})}).catch(e=>{console.error(e.stack);process.exitCode=1})
