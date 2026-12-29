// Adapted for Infuse, 2026-12-29. SPDX-License-Identifier: AGPL-3.0-only
'use strict'
// A very short final HLS segment may not contain independent stream headers.
// Let the same demuxer read adjacent rows, without deleting video or shifting
// encryption sequence numbers. Never cross a discontinuity or a key change.
function coalesce(pl){
 if(!Array.isArray(pl?.rows)||pl.rows.length<4||!pl.text)return false
 const parts=pl.text.split(/\r?\n/),segments=[]
 let at=-1
 for(let i=0;i<parts.length;i++){
  const line=parts[i].trim()
  if(line.startsWith('#EXTINF:'))at=i
  if(line&&!line.startsWith('#')){
   if(at<0||at>=i)return false
   const duration=Number.parseFloat(parts[at].trim().slice(8))
   if(!(duration>0)||!Number.isFinite(duration))return false
   segments.push({at,end:i,duration})
   at=-1
  }
 }
 if(segments.length!==pl.rows.length)return false
 const last=segments.at(-1)
 if(last.duration>1.1)return false
 let start=segments.length-1,total=last.duration
 while(start>1&&start>segments.length-4&&total<1.5){
  const prev=segments[start-1]
  if(parts.slice(prev.end+1,segments[start].at).some(x=>x.trim()))break
  if(prev.duration+total>14)break
  total+=prev.duration
  start--
 }
 if(start===segments.length-1)return false
 const rows=pl.rows.slice(start)
 const key=x=>x.split('\n').find(l=>l.startsWith('#EXT-X-KEY:'))||''
 const seq=x=>Number(x.match(/#EXT-X-MEDIA-SEQUENCE:(\d+)/)?.[1])
 if(rows.some((x,n)=>seq(x)!==seq(rows[0])+n||key(x)!==key(rows[0])))return false
 const merged=rows[0].split('\n').filter(l=>l&&l!=='#EXT-X-ENDLIST')
 for(const r of rows.slice(1)){
  const pair=r.split('\n').filter(l=>l.startsWith('#EXTINF:')||l.startsWith('http://127.0.0.1:'))
  if(pair.length!==2)return false
  merged.push(...pair)
 }
 merged.push('#EXT-X-ENDLIST','')
 const first=segments[start]
 parts[first.at]='#EXTINF:'+Number(total.toFixed(7))+','
 parts.splice(first.end+1,last.end-first.end)
 pl.rows.splice(start,rows.length,merged.join('\n'))
 pl.text=parts.join('\n')
 return true
}
module.exports=coalesce
