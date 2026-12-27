// Adapted for Infuse, 2026-12-27. SPDX-License-Identifier: AGPL-3.0-only
const cache=new Map();
module.exports=(port,u,row)=>{
const key=row||"http://127.0.0.1:"+port+u.pathname+u.search;
const old=cache.get(key);if(old&&old.until>Date.now()){cache.delete(key);cache.set(key,old);return old.p;}
const fetchPart=async()=>{if(row)return require("./vod-hls").read(row);const r=await fetch(key,{redirect:"error",signal:AbortSignal.timeout(12000)});
if(!r.ok){await r.body?.cancel();throw Error("status")}
let size=0,chunks=[];for await(const c of r.body){if((size+=c.length)>12582912)throw Error("large");chunks.push(c)}
const b=Buffer.concat(chunks);if(b[0]!==71||b[188]!==71||b[376]!==71||b.length%188)throw Error("format");return b};const p=fetchPart().catch(async e=>{if(["large","format"].includes(e.message))throw e;await new Promise(r=>setTimeout(r,250));return fetchPart()});
cache.set(key,{p,until:Date.now()+45000});while(cache.size>10)cache.delete(cache.keys().next().value);
p.catch(()=>{if(cache.get(key)?.p===p)cache.delete(key)});return p}
