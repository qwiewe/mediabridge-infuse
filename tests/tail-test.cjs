const merge=require('../server/modules/emby/merge-tail'),hls=require('../server/modules/emby/vod-hls'),assert=require('node:assert/strict')
const make=(ds,marker='',key='')=>{
 const text=['#EXTM3U','#EXT-X-MEDIA-SEQUENCE:101',key,...ds.flatMap((d,i)=>[i===ds.length-1?marker:'','#EXTINF:'+d+',','http://localhost/api/emby/hls/test/s'+i+'.ts']),'#EXT-X-ENDLIST',''].join('\n')
 return {text,rows:hls(text,18086)}
}
for(const ds of [[6,6,6,6,.083],[5,4,1,.35,.22],[5,4,2,1,1],[2.2,3.3,4.4,.75]]){
 let pl=make(ds)
 assert(merge(pl))
 assert.equal(pl.rows.length,(pl.text.match(/#EXTINF:/g)||[]).length)
 assert.equal(pl.rows.join('').split('/test/s').length-1,ds.length)
 assert(Math.abs([...pl.text.matchAll(/#EXTINF:([\d.]+)/g)].reduce((n,m)=>n+Number(m[1]),0)-ds.reduce((a,b)=>a+b,0))<1e-6)
 assert.equal(pl.rows.at(-1).match(/#EXT-X-MEDIA-SEQUENCE:(\d+)/)[1],String(101+pl.rows.length-1))
}
for(const p of [make([6,6,6,6,2]),make([6,6,6,6,.5],'#EXT-X-DISCONTINUITY'),make([6,6,6,.5],'#EXT-X-KEY:METHOD=NONE'),make([6,6,6]),make([6,6,18,.9])])assert(!merge(p))
console.log('PASS short tail join, duration/sequence and original part count, boundaries and independent clips')
