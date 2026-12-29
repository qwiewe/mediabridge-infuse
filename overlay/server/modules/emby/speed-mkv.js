// Adapted for Infuse, 2026-12-29. SPDX-License-Identifier: AGPL-3.0-only
'use strict'
// Per-playlist, byte-range-readable Matroska. All input is prevalidated TS.
// Use small bounded containers and fixed-width cue offsets (also for files >4GiB).
function check(ok,code){if(!ok)throw Error(code)}
function bytes(n,k){
  check(Number.isSafeInteger(n)&&n>=0&&n<2**(k*8),'uint')
  const b=Buffer.alloc(k);b.writeUIntBE(n,0,k);return b
}
function id(n){return bytes(n,Math.ceil(Math.log2(n+1)/8))}
function len(n){
  check(Number.isSafeInteger(n)&&n>=0&&n<2**42-1,'length')
  let k=1;while(n>=2**(7*k)-1)k++
  return bytes(n+2**(7*k),k)
}
function element(code,data){return Buffer.concat([id(code),len(data.length),data])}
function master(code,...body){return element(code,Buffer.concat(body))}
function uint(code,n,k=4){return element(code,bytes(n,k))}
function readV(b,off,isId=false){
  const a=b[off];check(a,'vint')
  const k=Math.clz32(a)-23
  check(k<=(isId?4:8)&&off+k<=b.length,'width')
  let n=isId?a:a&(255>>k)
  for(let i=1;i<k;i++)n=n*256+b[off+i]
  check(Number.isSafeInteger(n),'width')
  return [n,off+k]
}
function *children(buf){
  let at=0
  while(at<buf.length){
    const [code,size]=readV(buf,at,true),[n,data]=readV(buf,size),end=data+n
    check(end<=buf.length,'truncated')
    yield {code,data:buf.subarray(data,end),raw:buf.subarray(at,end)}
    at=end
  }
}
const val=(e,code)=>{let f=[...children(e.data)].find(x=>x.code===code);check(f,'field');return f.data}
const number=b=>b.readUIntBE(0,b.length)
function decode(b){
  const root=[...children(b)]
  check(root.length===2&&root[0].code===0x1a45dfa3&&root[1].code===0x18538067,'ebml')
  const top=[...children(root[1].data)],track=top.find(x=>x.code===0x1654ae6b)
  check(track&&number(val(top.find(x=>x.code===0x1549a966),0x2ad7b1))===1000000,'timebase')
  const streams=[...children(track.data)].filter(x=>x.code===0xae)
  check(streams.length===2&&number(val(streams[0],0xd7))===1&&number(val(streams[1],0xd7))===2,'tracks')
  const video=val(streams[0],0x86).toString(),audio=val(streams[1],0x86).toString()
  check(video==='V_MPEG4/ISO/AVC'&&audio==='A_AAC','codec')
  const cfg=val(streams[0],0x63a2),asc=val(streams[1],0x63a2),size={data:val(streams[0],0xe0)}
  check(cfg.length>=8&&asc.length>=2,'codec config')
  const width=number(val(size,0xb0)),height=number(val(size,0xba))
  const signature=[width,height,video,cfg[1],cfg[3],audio,asc.toString('hex')].join('/')
  const groups=[];let firstVideo=null,firstAudio=null,lastVideo=null,lastAudio=null,videoKey=false
  for(const c of top){
    if(c.code!==0x1f43b675)continue
    let time=null
    const blocks=[]
    for(const block of children(c.data)){
      if(block.code===0xe7){time=number(block.data);continue}
      if([0xa7,0xab,0xbf,0xec].includes(block.code))continue
      check(block.code===0xa3&&time!=null,'block')
      const d=block.data
      check(d.length>4&&(d[0]===129||d[0]===130)&&!(d[3]&6),'track')
      const pts=time+d.readInt16BE(1)
      if(d[0]===129){
        if(firstVideo==null){firstVideo=pts;videoKey=!!(d[3]&128)}
        lastVideo=Math.max(lastVideo||0,pts)
      }else{
        if(firstAudio==null)firstAudio=pts
        lastAudio=Math.max(lastAudio||0,pts)
      }
      blocks.push(block.raw)
    }
    if(blocks.length)groups.push({time,blocks:Buffer.concat(blocks)})
  }
  check(groups.length&&firstVideo!=null&&firstAudio!=null&&videoKey,'no random access')
  check(Math.abs(firstAudio-firstVideo)<550,'audio drift')
  const header=root[0].raw,tracks=track.raw
  return {header,tracks,video,signature,width,height,firstVideo,firstAudio,lastVideo,lastAudio,groups}
}
function clusters(o,delta){
  return Buffer.concat(o.groups.map(({time,blocks})=>{
    let ts=time+delta
    if(ts<0&&ts>=-500){
      const rebased=[]
      for(const block of children(blocks)){
        const body=Buffer.from(block.data);body.writeInt16BE(body.readInt16BE(1)+ts,1)
        rebased.push(element(0xa3,body))
      }
      return master(0x1f43b675,uint(0xe7,0),...rebased)
    }
    return master(0x1f43b675,uint(0xe7,ts),blocks)
  }))
}
function indexOf(first,ms,slots,lead){
  const end=ms.at(-1),timeline=Buffer.alloc(8)
  timeline.writeDoubleBE(end+lead)
  const info=master(0x1549a966,uint(0x2ad7b1,1000000),element(0x4489,timeline),
    element(0x4d80,Buffer.from('MediaBridge')),element(0x5741,Buffer.from('MediaBridge')))
  const tracks=first.tracks
  const seek=(code,offset)=>master(0x4dbb,element(0x53ab,id(code)),uint(0x53ac,offset,6))
  function seekHead(start){
    return master(0x114d9b74,seek(0x1549a966,start),seek(0x1654ae6b,start+info.length),seek(0x1c53bb6b,start+info.length+tracks.length))
  }
  const seekTable=seekHead(seekHead(0).length)
  const start=seekTable.length+info.length+tracks.length
  const offsets=[0];for(const n of slots)offsets.push(offsets.at(-1)+n)
  // Every cue is exactly 21 bytes. Allocate the table only once. No
  // duplicate dry run or temporary buffers for every entry in a long movie.
  const entrySize=21
  const prefix=Buffer.from('bb93b38400000000b78bf78101f186000000000000','hex')
  const body=Buffer.allocUnsafe(slots.length*entrySize)
  const base=start+4+len(body.length).length+body.length
  for(let j=0;j<slots.length;j++){
    const p=entrySize*j
    prefix.copy(body,p)
    body.writeUInt32BE(ms[j]+lead,p+4)
    body.writeUIntBE(base+offsets[j],p+15,6)
  }
  const table=element(0x1c53bb6b,body)
  const header=Buffer.concat([first.header,id(0x18538067),len(start+table.length+offsets.at(-1)),seekTable,info,tracks,table])
  const list=offsets.map(x=>x+header.length)
  return {header,offsets:list,Size:list.at(-1),RunTimeTicks:(end+lead)*10000}
}
function pad(n){
 if(n===0)return Buffer.alloc(0)
 check(n>=2&&n<2**28,'space')
 for(let k=1;k<=4;k++)if(n>=k+1&&n-k-1<2**(7*k)-1)return Buffer.concat([Buffer.from([0xec]),bytes(n-1-k+2**(7*k),k)])
 throw Error('space')
}
module.exports={len,decode,clusters,indexOf,pad,children}
