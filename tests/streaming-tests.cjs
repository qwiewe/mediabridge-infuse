'use strict'
const fs=require('fs'),assert=require('assert/strict')
const {EventEmitter}=require('events')
const s=fs.readFileSync(require('path').join(__dirname,'../server/modules/emby/routes.js'),'utf8')
let misses=0
const serve=new Function('require','log','console','failMovie',s.slice(s.indexOf('async function serveStream('),s.indexOf('function sendOut('))+';function foreground(){return true}return serveStream')(require,{logResult(){}},{log(){}},()=>misses++)
const media=[1560,1780,1430,945,324,891,1170,930,711,1200].map((n,i)=>{
 const b=Buffer.alloc(n*188,i)
 for(let k=0;k<b.length;k+=188){b[k]=71;b[k+1]=1;b[k+2]=33;b[k+3]=16+(k/188)%16}
 return b
})
const pinned=new Map([0,1,2,media.length-1].map(n=>[n,Promise.resolve(media[n])]))
const pl={pinned,warm:new Map(media.map((b,i)=>[i,Promise.resolve(b)])),text:media.map((_,i)=>'#EXTINF:2,\nhttp://localhost/api/emby/hls/'+i).join('\n'),align:require('../server/modules/emby/timeline-v13').alignment('x',media[0])}
const out={playlist:pl,best:'sample',movieId:'synthetic'}
async function get(range,method='GET'){
 const r=new EventEmitter(),list=[]
 r.writeHead=(code,h)=>{r.code=code;r.headers=h}
 r.flushHeaders=()=>{}
 r.end=()=>{r.ended=true}
 r.write=p=>{list.push(p);return true}
 r.destroy=()=>{r.destroyed=true}
 await serve({headers:{range,'user-agent':'Infuse'},socket:{localPort:18086},method},r,out,'test')
 return {code:r.code,h:r.headers,b:Buffer.concat(list),ended:r.ended}
}
;(async()=>{
 const head=await get(null,'HEAD')
 const a=await get('bytes=0-')
 assert.equal(head.h['Content-Length'],a.b.length)
 assert.equal(a.b.length,pl.byteMap.Size)
 for(let j=0;j<4;j++){
  const start=pl.byteMap.offsets[4]+188
  const b=await get('bytes='+start+'-')
  assert.equal(b.b.length,a.b.length-start)
  assert.deepEqual(b.b,a.b.subarray(start))
  assert(b.ended)
 }
 assert.equal(misses,0)
 for(const n of [1,4,100,187,188,189,24000,250000,750000,1500000]){
  assert.deepEqual((await get('bytes=-'+n)).b,a.b.subarray(-n))
 }
 const decoded=[]
 for(let k=0;k<a.b.length;k+=188){
  assert.equal(a.b[k],71)
  if(a.b[k+1]!==31)decoded.push(a.b.subarray(k,k+188))
 }
 assert.deepEqual(Buffer.concat(decoded),Buffer.concat(media))
 console.log('PASS non-uniform TS segments, padded byte continuity, repeated tail reads and exact payload')
})().catch(e=>{console.error(e);process.exit(1)})
