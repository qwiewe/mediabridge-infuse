'use strict'
const assert=require('node:assert/strict')
const mkv=require('../server/modules/emby/speed-mkv')
const first={header:Buffer.alloc(0),tracks:Buffer.alloc(0)}
for(const n of [1,6,7,780,781,1669,7200]){
 const slots=Array(n).fill(4100000)
 const ms=Array.from({length:n+1},(_,j)=>4000*j)
 const index=mkv.indexOf(first,ms,slots,23)
 assert.equal(index.Size,index.header.length+4100000*n)
 assert.equal(index.RunTimeTicks,(4000*n+23)*10000)
 const header=index.header
 const start=4+Math.clz32(header[4])-23
 const cues=[...mkv.children(header.subarray(start))].find(x=>x.code===0x1c53bb6b)
 const points=[...mkv.children(cues.data)]
 assert.equal(points.length,n)
 for(const [j,p] of points.entries()){
  const [t,loc]=[...mkv.children(p.data)]
  assert.equal(t.data.readUInt32BE(),ms[j]+23)
  const offset=[...mkv.children(loc.data)].find(x=>x.code===0xf1)
  assert.equal(offset.data.readUIntBE(0,6)+start,index.offsets[j])
 }
}
console.log('PASS Matroska cue times and offsets including files larger than 4 GiB')
