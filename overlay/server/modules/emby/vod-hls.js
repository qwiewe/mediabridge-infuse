// Adapted for Infuse, 2026-12-27. SPDX-License-Identifier: AGPL-3.0-only
module.exports=(text,port)=>{
const local=x=>{const u=new URL(x);if(!/^\/api\/emby\/hls\/.+/.test(u.pathname))throw Error(u.pathname.slice(0,14));return "http://127.0.0.1:"+port+u.pathname+u.search};
let seq=0,key="",dur="",target=30;const rows=[];let elapsed=0;const align=text.includes("#EXT-X-DISCONTINUITY");
for(let l of text.split(/\r?\n/)){l=l.trim();
if(l.startsWith("#EXT-X-MEDIA-SEQUENCE:"))seq=Number(l.split(":")[1]);
if(/^#EXT-X-KEY:METHOD=NONE$/i.test(l)){key="";continue}
if(l.startsWith("#EXT-X-KEY:")){l=l.replace(/, +/g,",");if(!/^#EXT-X-KEY:METHOD=AES-128,URI="[^"]+"(,IV=0x[0-9a-f]+)?$/i.test(l))throw Error("unsupported");key=l.replace(/URI="([^"]+)"/,(_,x)=>'URI="'+local(x)+'"')}
if(l.startsWith("#EXTINF:"))dur=parseFloat(l.split(":")[1]);
if(l&&!l.startsWith("#")){rows.push(["#EXTM3U",align?"#VOD-OFFSET:"+elapsed.toFixed(6):"","#EXT-X-VERSION:3","#EXT-X-TARGETDURATION:"+Math.max(target,Math.ceil(dur)),"#EXT-X-MEDIA-SEQUENCE:"+seq++,key,"#EXTINF:"+dur+",",local(l),"#EXT-X-ENDLIST",""].join("\n"))
elapsed+=dur;} }return rows};
module.exports.read=manifest=>new Promise((resolve,reject)=>{
const off=manifest.match(/#VOD-OFFSET:([0-9.]+)/)?.[1];const child=require("child_process").execFile("ffmpeg",["-nostdin","-v","error","-protocol_whitelist","pipe,http,tcp,crypto","-allowed_extensions","ALL","-extension_picky","0","-f","hls","-i","pipe:0","-map","0:v:0","-map","0:a:0?","-copyts",...(off?["-start_at_zero","-output_ts_offset",off]:[]),"-c","copy","-mpegts_copyts","1","-f","mpegts","pipe:1"],{encoding:"buffer",timeout:15000,maxBuffer:12582912},(err,b,stderr)=>err||b[0]!==71?reject(Error("HLS "+stderr.toString().replace(/http\S+/g,"...").slice(0,100))):resolve(b));child.stdin.on("error",()=>{});child.stdin.end(manifest)})
