const fs=require('fs'),assert=require('assert/strict'),{EventEmitter}=require('events')
const s=fs.readFileSync(require('path').join(__dirname,'../server/modules/emby/routes.js'),'utf8')
const serve=new Function('require','log','console',s.slice(s.indexOf('async function serveStream('),s.indexOf('function sendOut('))+';function foreground(){return true}return serveStream')(require,{logResult(){}},{log(){}})
const pieces=[1800,131,80,190].map((n,i)=>Buffer.alloc(188*n,i))
const pinned=new Map(pieces.map((p,i)=>[i,Promise.resolve(p)]))
pinned.delete(2)
const out={playlist:{pinned,completed:new Map([[2,pieces[2]]]),warm:new Map([[2,Promise.resolve(pieces[2])]]),text:pieces.map((_,i)=>'#EXTINF:4,\nhttp://localhost/api/emby/hls/'+i).join('\n')}}
const b=Buffer.concat(pieces)
async function get(range,method='GET'){
 const r=new EventEmitter(),list=[]
 r.writeHead=(code,h)=>{r.code=code;r.headers=h};r.flushHeaders=()=>{};r.end=()=>{};r.write=p=>{list.push(p);return true}
 await serve({headers:{range,'user-agent':'Infuse'},socket:{localPort:18086},method},r,out,'test')
 return {code:r.code,h:r.headers,buf:Buffer.concat(list)}
}
;(async()=>{
assert.equal((await get(null,'HEAD')).h['Content-Length'],b.length)
assert(out.playlist.byteMap.saved>0)
out.playlist.completed.clear()
assert.deepEqual((await get('bytes=0-')).buf,b)
assert.equal(out.playlist.byteMap.Size,b.length);assert.equal(out.playlist.byteMap.RunTimeTicks,16e7);assert.deepEqual((await get('bytes=232345-345678')).buf,b.subarray(232345,345679))
assert.deepEqual((await get('bytes=-811')).buf,b.subarray(-811))
assert.equal((await get('bytes=999999-')).code,416)
assert.equal((await get('bytes=999999999999999999999-')).code,416)
assert.equal((await get('bytes=-0')).code,416)
assert.equal((await get('bytes=12-10')).code,416)
assert.equal((await get('bytes=-')).code,416)
for(let n=0;n<240;n++){
 const start=n*34589%b.length,end=Math.min(start+(n*65413%89013),b.length-1)
 const result=await get('Bytes='+start+'-'+end)
 assert.equal(result.code,206)
 assert.deepEqual(result.buf,b.subarray(start,end+1))
 assert.equal(result.h['Content-Length'],end-start+1)
}
console.log('PASS 240 random and repeated seeks, including suffix and malformed boundaries')
console.log('HEAD, full range, cross-boundary seek, tail probe and 416 passed')
})()
