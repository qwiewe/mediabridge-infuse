// Adapted for Infuse, 2026-12-29. SPDX-License-Identifier: AGPL-3.0-only
'use strict'
// MPEG-TS timestamps wrap at 2^33, in ticks of 1/90000 second.
// Keep all original audio/video bytes. Apply the same offset to every track
// and clock in a segment whose timeline has restarted at an HLS boundary.
const wrap=2**33, half=wrap/2
const mod=n=>((n%wrap)+wrap)%wrap
function read(b,i){
 return (b[i]>>1&7)*2**30+b[i+1]*2**22+(b[i+2]>>1)*2**15+b[i+3]*128+(b[i+4]>>1)
}
function write(b,i,t){
 const n=mod(t)
 b[i]=(b[i]&0xf1)|((Math.floor(n/2**30)&7)<<1)
 b[i+1]=Math.floor(n/2**22)&255
 b[i+2]=((n>>>15&127)<<1)|1
 b[i+3]=n>>>7&255
 b[i+4]=((n&127)<<1)|1
}
function clock(b,i,diff){
 const n=mod(b.readUInt32BE(i)*2+(b[i+4]>>7)+diff)
 b.writeUInt32BE(Math.floor(n/2),i)
 b[i+4]=(b[i+4]&127)|((n&1)<<7)
}
function scan(b,offset){
 for(let j=0;j+188<=b.length;j+=188){
  if(b[j]!==71)break
  const flags=b[j+3],adapt=flags&32
  if(offset!=null&&adapt&&b[j+4]>=7&&b[j+4]<=183){
   let p=j+6
   if(b[j+5]&16){clock(b,p,offset);p+=6}
   if((b[j+5]&8)&&p+6<=j+5+b[j+4])clock(b,p,offset)
  }
  if(!(flags&16)||!(b[j+1]&64)||(flags&192))continue
  const i=j+4+(adapt?1+b[j+4]:0)
  if(i+14>j+188||b[i]||b[i+1]||b[i+2]!==1||(b[i+6]&192)!==128||!(b[i+7]&128)||b[i+8]<5)continue
  if(offset==null){if((b[i+3]&240)===224)return read(b,i+9);continue}
  write(b,i+9,read(b,i+9)+offset)
  if((b[i+7]&64)&&b[i+8]>=10&&i+19<=j+188)write(b,i+14,read(b,i+14)+offset)
 }
 return null
}
function alignment(text,first){
 if(!/^#EXT-X-DISCONTINUITY\s*$/m.test(text))return null
 const start=scan(first)
 if(start==null)return null
 let elapsed=0
 const times=Array.from(text.matchAll(/^#EXTINF:([\d.]+)/gm),m=>{
  const exp=start+Math.round(elapsed*90000)
  elapsed+=Number(m[1])
  return exp
 })
 return (j,b)=>{
   if(!j||!Number.isFinite(times[j]))return b
   const actual=scan(b)
   if(actual==null)return b
   const delta=mod(times[j]-actual+half)-half
   if(Math.abs(delta)<45000)return b
   const fixed=Buffer.from(b)
   scan(fixed,delta)
   return fixed
 }
}
module.exports={alignment,read,write,scan}
