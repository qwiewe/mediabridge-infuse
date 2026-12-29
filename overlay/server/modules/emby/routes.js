// Adapted for Infuse, 2026-12-29. SPDX-License-Identifier: AGPL-3.0-only
'use strict';
/**
 * Emby 层路由
 *
 * 已实现：
 *   GET  /api/emby/System/Info/Public        握手：客户端据此确认这是 Emby 服务器
 *   GET  /api/emby/System/Info               完整服务器信息（**诚实子集**：只回面板真有的字段，见「十」#20）
 *   GET  /api/emby/System/Ping               连通性探针：回常量 `Emby Server`（**免鉴权**，见「十」#19）
 *   POST /api/emby/Users/AuthenticateByName  登录：校验面板账号（见「Emby → 账号管理」）
 *   GET  /api/emby/Users/{UserId}            取用户资料
 *   GET  /api/emby/Users/{UserId}/Views      媒体库列表（每个启用的首页插件行 = 一个库；不再是留白）
 *   GET  /api/emby/Users/{UserId}/Items/Resume   继续观看（读 `playback` 表的未看完条目；必须注册在 Items/{ItemId} 之前）
 *   GET  /api/emby/Users/{UserId}/Items      条目列表（列表数据由首页模块决定：认 ParentId=<库Id>；其余如实空；
 *                                            **AccessToken 一律校验**（5-1 起对齐真机，不再分支路）；只验 token 不比对 UserId（5-2））
 *   GET  /api/emby/Users/{UserId}/Items/{ItemId}  单条详情（元数据 + 源绑定走本模块设置里的聚合地址）
 *   POST /api/emby/Users/{UserId}/Items/{ItemId}/HideFromResume  「从继续观看里移除 / 恢复」（`Hide=false` 恢复）
 *   POST|DELETE /api/emby/Users/{UserId}/PlayedItems/{ItemId}    「标记已看 / 未看」（POST=已看、DELETE=未看）
 *   POST /api/emby/Sessions/Playing[/Progress|/Stopped]  客户端播放上报（落库，见下面「播放进度上报」）
 *   POST|DELETE /api/emby/Users/{UserId}/PlayingItems/{ItemId}[/Progress]  播放上报（Emby **旧版族**：
 *                                                ItemId 在路径、参数在 query、无 JSON body；同落一处库）
 *   POST /api/emby/Items/{ItemId}/PlaybackInfo   播放信息（版本清单 = 线路，Path 指向下面的 Stream）
 *   GET  /api/emby/Items/{ItemId}/Stream         拉流（现取地址后按版本 Id 里的 `playVia` **分档落法**：
 *                                                `client` 302 / 清单 200 中继；`proxy` 面板代持请求头中继，
 *                                                见 ADR-0042。本地部署的源会把回环地址换成客户端域名）
 *   GET  /api/emby/videos|Videos/{ItemId}/stream[.{ext}]  直连播放（**Emby 标准端点**：实测客户端播直连时
 *                                                走的是这条 + MediaSourceId，而不是上面那条 Path；
 *                                                两种大小写都注册 —— 小写是早期日志实录，大写是 Emby 官方路径）
 *   GET  /api/emby/stream                         `proxy` 档清单改写出的分片子地址（验签名，不校验 token；
 *                                                与 /api/agg/stream?seg= 同一实现，只是必须落在实例端口收的
 *                                                /api/emby/ 前缀下）
 *   GET  /api/emby/Items/{ItemId}/Download       下载（与拉流**同一条链路**：MediaSourceId → 现取地址 → 落法；
 *                                                `client` 档 302 之后文件名/断点续传归源站，面板不扛流量）
 *   GET  /api/emby/Videos/{ItemId}/{MediaSourceId}/Subtitles/{Index}/Stream.{Format}
 *                                                字幕内容（**Emby 标准**形状；`Index` = 版本里字幕流的流序号，
 *                                                面板取版本 Id 载荷的 `s[Index]` → 字幕插件 `fetch`；另注册
 *                                                带 `StartPositionTicks` 的变体，见 emby-realdevice #23）
 *   GET  /api/emby/Shows/{Id}/Seasons        剧的季列表（**占位**：插件的 seasons[]；UserId 在 query 里）
 *   GET  /api/emby/Shows/{Id}/Episodes       某一季的分集（**占位**：插件的取季动作；UserId/SeasonId 在 query 里）
 *   GET  /api/emby/Items/{Id}/Images/{type}  图片（**豁免 token**；tag = `cpimg.<base64url(URL)>.<签名>`，验签不过 404；**一律 302** 到原图；支持 `/Images/{type}/{index}`）
 *   GET  /api/emby/Users/{UserId}/Images/{type}  用户头像（**豁免 token**；**回品牌图标**
 *                                                `assets/default-avatar.png`，tag = 文件内容 md5；文件缺失 404，见 service.userImage）
 *   GET  /api/emby/Items/{Id}/Similar        相似推荐（按条目坐标反查上游，归 emby 层）
 *
 * 面板自用（不是 Emby 客户端协议，但同样必须注册在通配之前）—— **都走面板门禁**：
 *   GET    /api/emby/instances                Emby 实例列表（含运行态与账号/会话/库数）
 *   POST   /api/emby/instances                新增实例（端口留空则自动挑一个空闲的）
 *   PATCH  /api/emby/instances/{iid}          改名 / 改端口 / 改首页插件 / 改搜索域 / 启停
 *   DELETE /api/emby/instances/{iid}          删实例（连带删掉它的账号与进度；默认实例不给删）
 *   GET    /api/emby/home-plugins             可选首页插件清单（实例编辑弹窗的下拉用）
 *   GET    /api/emby/meta-domains             可选元数据域清单（实例编辑弹窗的多选用：这个实例的搜索走哪些域）
 *   GET/POST    /api/emby/instances/{iid}/accounts       账号列表 / 新增（**按实例**）
 *   PUT/DELETE  /api/emby/instances/{iid}/accounts/{id}  改（用户名/密码）/ 删
 *   （元数据插件自己的设置（token / 基地址）与自检在**它自己的设置页**里：插件 → 该插件 → 设置）
 *   （首页插件的行清单 / 参数 / token 在**首页插件自己的设置页**里：插件 → 该插件 → 设置。
 *    原先那 8 个 `/api/emby/home/**` 端点已随批次 9 删除 —— 老宿主与老管理面没了。）
 *
 * 通配（必须注册在最后）：
 *   ANY  /api/emby/*rest   其余请求一律**记一行**日志 + 回 501，待明确需求后再实现
 *
 * **日志口径**：**每个请求都记一行，不做筛选**（见 `./log.js`）——
 * 2xx 记为成功、≥400 记为失败、未实现记 `未实现#N`，都带客户端标记与 query 摘要。
 * 量靠别处压：面板「日志」页是**固定条数的内存环形缓冲**，页面里还能按级别过滤。
 * 查看：面板「面板设置 → 日志」（内存最近 N 条）+ `docker logs`（长期，自带轮转）。
 *
 * **AccessToken 校验**：除下面这些豁免项外，所有端点都先过 `service.authorize()`
 *   （豁免：握手（`System/Info/Public` + `System/Ping`）/ 登录 / 面板自用端点 / 501 通配 / **图片端点**：条目图片 `Items/{Id}/Images/{type}`
 *   与用户头像 `Users/{UserId}/Images/{type}` —— 实测 8 条图片请求里 5 条带 `x-emby-authorization`、
 *   3 条**什么凭证都不带**（原生 Rex 客户端），要求 token 会让那部分客户端图全挂；
 *   而非图片请求 9/9 都带 `x-emby-token`）。
 *
 * 端点清单与规矩见 docs/emby-compat.md。
 */
const { sendJson, sendBuffer, readBody, readRawBody, encodeLocation } = require('../../core/http');
const service = require('./service');
const { imageKindOf } = require('../../core/image-url');
/* 流内核（agg 拥有）：`proxy` 档的清单子地址与字节中继都共用那一份，别再各写一遍 */
const streamKernel = require('../agg/stream');
const log = require('./log');
const metaBridge = require('./meta-bridge');
const db = require('./db');
const home = require('./home');
const instance = require('./instance');
const meta = require('./meta');
const listener = require('./listener');

/* 取 UserId：真机客户端的写法**不统一** —— CapyPlayer 在 `Shows/NextUp`、`Shows/{id}/Seasons`、
 * `Items/{id}/Similar` 上发小写 `userId`，在 `Items` 与 `PlaybackInfo` 上发驼峰 `UserId`（Emby 约定是后者）。
 * 两种都认：小写那几条以前取到 null，被 `assertUser` 判成"id 不属于任何账号 → 404"，
 * 剧页的季列表与相似推荐整条铺不出来（NextUp 侥幸没事 —— 它只验 token、不看 UserId，能兜回来）。 */
const userIdOf = (query) => query.get('UserId') || query.get('userId');

/* 取 SeasonId：同一个客户端在参数大小写上本来就混着发（见上面的 `userId`）。
 * 小写 `seasonId` 取不到时，分集列表会回 **200 但 Items=0** —— 静默空，比 404 更难查，照样放宽。 */
const seasonIdOf = (query) => query.get('SeasonId') || query.get('seasonId');

/**
 * 未实现端点的统一回应：**记一行**日志（返回序号）+ 501。
 *
 * 通配路由 与「路径形状被已实现端点占住、但 Id 不归它管」的请求共用 ——
 * 后者指 `Users/{UserId}/Items/{ItemId}` 这条：`Items/Resume` / `Items/Latest`（继续观看 / 最新）
 * 路径形状一样，但这里只认本面板发出去的条目 Id（前缀归元数据域），认不出的仍按「未实现」记一行 + 501，不静默吞掉。
 *
 * `body` 可选（通配路由读下来的原始体）：只用来打一行摘要（掩码 + 压平 + 限长，见 `log.bodyBrief`）。
 * POST 端点没有 query，不看 body 就无从知道客户端报了什么。
 */
function notImplemented(req, res, { pathname, query, body }) {
  const n = log.logMissing(req, { pathname, query, body });
  res.writeHead(501, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(
    JSON.stringify({
      error: 'EMBY_ENDPOINT_NOT_IMPLEMENTED',
      path: pathname,
      logSeq: n,
      hint: '该端点尚未实现，已记录到面板日志',
    })
  );
}

/**
 * 把 service 结果落到响应上。真机的错误体（401 / 404）是**纯文本**、成功体才是 JSON：
 * `out.text` 有值即按 `text/plain` 回，否则按 JSON 回。所有受保护端点的发送点都走这里，
 * 免得每处各判一次（`authorize` 的 401 与 `getUser` 的 404 都靠它出纯文本）。
 */
function sendResult(res, out) {
  if (out.text !== undefined) {
    return sendBuffer(res, out.status, Buffer.from(out.text, 'utf8'), 'text/plain; charset=utf-8');
  }
  return sendJson(res, out.status, out.body);
}

/**
 * 把 `resolveStream` 的结果落到响应上。**三种形态**（由内核的 `planStream` 分档，见 ADR-0042）：
 *
 *   · `out.stream`   —— 302，只回一个 `Location`，字节全在源与客户端之间跑（`client` 档的非清单线路）
 *   · `out.playlist` —— 200，回一份**改写过的 HLS 清单**（`client` 补绝对 / `proxy` 换成面板签名子地址）：
 *     清单**不能 302** —— 里面的地址是相对的，客户端按"自己最初请求的那条 URL"拼，
 *     一跳过去它就拼到面板身上了（实测 VidHub 的 ffmpeg 去打 `/videos/{Id}/360p/video.m3u8` → 501）。
 *     ⚠️ 面板搬的是**一份清单**（几百字节），不是媒体流量。
 *   · `out.relay`    —— 200，**面板代持请求头**去取字节并搬到客户端（`proxy` 档的非清单线路）：
 *     客户端带不了那串鉴权头，只能由面板带头发给上游。搬运按对象大小分两档（见 ADR-0078）：
 *     8MB 以内的（含 HLS 分片）**单连接边下边发**（不探、不切、不重下）；更大的才**分块并发**
 *     （有界 Range 切块，参数见面板设置 `streamRelay`），且第一发当**流式前缀**先吐。
 *     实现在 `../agg/stream.js` 的 `relayBytes`（与 agg 流端点同一份）。
 *
 * 本地部署的源回的地址是回环地址，这里拿到的已经是**换过域名**的那份（见源插件的地址改写）。
 *
 * `verb` 只进日志那行（拉流 / 下载）：两个端点共用这一段，日志里得能分清是哪条在跑。
 */
const health=require('./route-health')
let demand=null
function foreground(id){
 const now=Date.now()
 if(!demand||demand.until<now)return true
 return demand.id===id
}
function failMovie(out){
 if(out?.movieId&&out.best&&!out.unstable)health.sample(out.movieId,out.best,0,'stream')
 if(out?.movieId?.includes('_tv_s')){try{require('./series-index').run("update episodes set due=0,priority=99 where id=?",out.movieId)}catch{}}
 if(!out?.best||!out?.movieId)return;
 out.unstable=true;
 const blocked=service.resolveStream.rejected ||= new Map();
 if(blocked.size>=400)blocked.clear();
 blocked.set(out.movieId+out.best,Date.now()+600000);
 try{require('./movie-index').open().prepare("update checks set priority=99,due=0,best=null where id=?").run(out.movieId)}catch{}
}
async function serveStream(req, res, out, label, verb = '拉流') {
  if (!out.stream && !out.playlist && !out.relay) {
    /* 失败时把**客户端原始 URL** 一起打出来 —— 光看状态行根本不知道它回传了什么
     * `MediaSourceId`（排查"缺少 vod"时就卡在这）。**只在失败时打**，所以并成一行。 */
    log.logResult(req, `${verb} ${label}`, out, '');
    return sendJson(res, out.status, out.body);
  }
  log.logResult(req, `${verb} ${label}`, { status: out.status, log: out.log });
  if(out.playlist && /Infuse/i.test(req.headers["user-agent"]||"") && out.playlist.text.includes("#EXTINF") && (out.playlist.rows||!/#EXT-X-(KEY|MAP|BYTERANGE)/.test(out.playlist.text))){
 const parts=out.playlist.text.split(/\r?\n/).filter(l=>l.trim()&&!l.startsWith("#"));
 if(parts.length&&parts.every(l=>{try{return new URL(l).pathname.startsWith("/api/emby/hls/")}catch{return false}})){
 const durations=Array.from(out.playlist.text.matchAll(/#EXTINF:([\d.]+)/g),x=>Number(x[1]));
 const offsets=[0];
out.playlist.started=true;const getPart=n=>out.playlist.warm?.get(n)||out.playlist.completed?.has(n)&&Promise.resolve(out.playlist.completed.get(n))||out.playlist.pinned?.get(n)||out.playlist.resumeParts?.get(n)||require("./segment-cache")(req.socket.localPort,new URL(parts[n]),out.playlist.rows?.[n]);
const layout=await startupMap(out.playlist);
 if(layout){offsets.splice(0,1);for(const off of layout.offsets)offsets.push(off)}
 const short=durations.length===parts.length&&durations.reduce((a,b)=>a+b,0)/parts.length<5
 if(!layout) {
  const edges={}
  for(const n of new Set([0,parts.length-1]))try{edges[n]=(await getPart(n)).length}catch{}
  for(let n=0;n<parts.length;n++)offsets.push(offsets[n]+(edges[n]||188*(short?Math.max(12288,Math.ceil(durations[n]*6250)):49152)))
 }
 const total=offsets.at(-1),port=req.socket.localPort;
 if(out.playlist.resumeSec>0&&!out.playlist.resumeParts&&durations.length===parts.length){
 let remain=out.playlist.resumeSec,n=0;while(n<durations.length-1&&remain>=durations[n])remain-=durations[n++];
 if(n>4){const saved=out.playlist.resumeParts=new Map();for(let k=n-1;k<=Math.min(n+1,parts.length-1);k++){
 const promise=getPart(k);saved.set(k,promise);promise.catch(()=>saved.delete(k))}
 setTimeout(()=>{saved.clear()},45000).unref()}
 }
 const m=/^bytes=(\d*)-(\d*)$/i.exec(String(req.headers.range||'').trim());
 if(m&&(!m[1]&&!m[2]||!Number.isSafeInteger(Number(m[1]))||!Number.isSafeInteger(Number(m[2])))){
   res.writeHead(416,{'Content-Range':'bytes */'+offsets.at(-1)});return res.end()
 }
 const start=m?(m[1]?Number(m[1]):Math.max(0,total-Number(m[2]))):0,end=m&&m[1]&&m[2]?Math.min(total-1,Number(m[2])):total-1;
 if(start>end){res.writeHead(416,{"Content-Range":"bytes */"+total});return res.end()}
 const h={"Content-Type":"video/mp2t","Content-Length":end-start+1,"Cache-Control":"no-store","Accept-Ranges":"bytes"};
 if(m)h["Content-Range"]="bytes "+start+"-"+end+"/"+total;
 // Repeated reads are normal when Infuse probes timestamps or seeks.
 // Only a real segment error should invalidate the route.
 console.log("TS range",start,end,total);
 res.writeHead(m?206:200,h);res.flushHeaders();if(req.method==="HEAD")return res.end();
 const ac=new AbortController();res.once("close",()=>ac.abort());
 const begin=Date.now();let sent=0
 const tr=out.trace,record=tr&&begin-tr.t0<90000&&(tr.reads?.length||0)<16?{lo:start,at:begin-tr.t0,up:0,stall:0,raw:0}:null
 if(record)(tr.reads ||= []).push(record)
 if(!start&&out.movieId){
  res.once('close',()=>console.log('V9 read',out.movieId,Date.now()-begin,sent))
 }
 try{
 const pad=Buffer.alloc(188*512,255);for(let k=0;k<pad.length;k+=188){pad[k]=71;pad[k+1]=31;pad[k+2]=255;pad[k+3]=16}
 const send=async b=>{for(let off=0;off<b.length;off+=262144){
 if(ac.signal.aborted)throw Error("closed")
 const part=b.subarray(off,off+262144);sent+=part.length
 if(record)record.n=sent
 if(!res.write(part)){
   const blockTime=Date.now()
   if(record)record.block=blockTime
   await require("events").once(res,"drain",{signal:ac.signal})
   if(record){record.stall+=Date.now()-blockTime;record.block=null}
   if(!start&&out.movieId&&sent<16000000&&Date.now()-blockTime>=750)console.log('V14 client wait',out.movieId,sent,Date.now()-blockTime)
 }
 }};
 for(let j=offsets.findIndex(x=>x>start)-1;j<parts.length&&offsets[j]<=end;j++){
 if(ac.signal.aborted)throw Error('closed')
 const slot=offsets[j+1]-offsets[j];
 const read=getPart;
 const pending=read(j);if(!j&&parts.length>1)read(parts.length-1).catch(()=>{});
 if(foreground(out.movieId)&&j+1<parts.length&&offsets[j+1]<=end)read(j+1).catch(()=>{});
 for(let k=j+2;foreground(out.movieId)&&k<=j+(j<32?(short?5:4):2)&&k<parts.length&&offsets[k]<=end;k++)read(k).catch(()=>{});
 const before=Date.now()
 if(record)record.pending=before
 let b=await pending;
 if(record){record.up+=Date.now()-before;record.pending=null;record.raw+=b.length}
 if(out.playlist.align)b=out.playlist.align(j,b)
 if(ac.signal.aborted)throw Error('closed')
 if(!start&&out.movieId&&(j===0||j===3||j<32&&Date.now()-before>600))console.log('V10 chunk',out.movieId,j,Date.now()-begin,Date.now()-before,b.length)
 if(b.length>slot){console.log("oversize",j,b.length,slot);throw Error("oversize")}
 if(b.length<slot){const tmp=Buffer.allocUnsafe(slot);tmp.fill(pad.subarray(0,188));const count=b.length/188,n=slot/188;
 for(let t=0;t<count;t+=32)b.copy(tmp,188*(t+Math.floor(t*(n-count)/count)),t*188,Math.min(b.length,(t+32)*188));b=tmp}
 const lo=Math.max(0,start-offsets[j]),hi=Math.min(slot,end+1-offsets[j]);
 if(j===parts.length-1){const pos=slot-b.length;
 for(let k=lo;k<Math.min(pos,hi);){const off=k%188,z=Math.min(pad.length-off,Math.min(pos,hi)-k);await send(pad.subarray(off,off+z));k+=z}
 if(hi>pos)await send(b.subarray(Math.max(0,lo-pos),hi-pos));continue}
 if(lo<b.length)await send(b.subarray(lo,hi));
 for(let k=Math.max(lo,b.length);k<hi;){const off=(k-b.length)%188,z=Math.min(pad.length-off,hi-k);await send(pad.subarray(off,off+z));k+=z}
 }
 res.end()
 }catch(e){if(!ac.signal.aborted){console.log('TS failed',e.name);failMovie(out);if(/^tmdb_\d+_movie$/.test(out.movieId||''))try{require('./movie-index').open().prepare("update checks set priority=99,due=0,best=null where id=? and checked<?").run(out.movieId,Date.now()-60000)}catch{}}res.destroy()}return;
 }
}
if (out.playlist) return sendBuffer(res, 200, Buffer.from(out.playlist.text, 'utf8'), out.playlist.contentType);
  /* 字节中继：搬运函数自己写响应头与状态行，这里不要再碰 `res` */
  if (out.relay) return streamKernel.relayBytes(req, res, out.relay);
  /* ⚠️ `Location` 里的**非 ASCII 必须先编码**：HTTP 头的值只认 ASCII，Node 碰上中文会直接抛
   * `Invalid character in header content ["Location"]` —— 那时状态行已经写了一半，
   * 客户端看到的是一个莫名其妙的 500（实测：源回的地址里带中文站名时会这样）。
   * 用 `encodeLocation`（`new URL().href`）而**不是** `encodeURI`：后者把 `%` 也转义，
   * 会把源直链已有的签名（`%3D`/`%2F`）编成 `%253D`，上游校验不过直接 400。 */
  res.writeHead(302, { Location: encodeLocation(out.stream.url), 'Cache-Control': 'no-store' });
  return res.end();
}

/**
 * 把 `{status, body}` 落到响应上：**没有 body 就 204 空体**。
 *
 * 播放上报与几个写端点共用 —— 这类端点的 body 本来就是可选的：有就回 JSON
 * （客户端拿它更新界面上的「已看 / 继续观看」），没有就一个字节都不回。
 */
// The exact same immutable map drives PlaybackInfo, HEAD, GET and all seeks.
async function startupMap(pl){
 if(!pl?.pinned?.size)return
 if(pl.byteMap)return pl.byteMap
 const durations=Array.from(pl.text.matchAll(/#EXTINF:([0-9.]+)/g),x=>Number(x[1]))
 const count=pl.text.split(/\r?\n/).filter(l=>l.trim()&&!l.startsWith('#')).length
 if(!count||count!==durations.length||!pl.pinned.has(0)||!pl.pinned.has(count-1))return
 const seconds=durations.reduce((a,b)=>a+b,0)
 if(!Number.isFinite(seconds)||seconds<=0)return
 // Freeze the set of completed, validated chunks before any await. Never
 // wait for speculative requests, or shift offsets after the first response.
 if(pl.layoutPending)return pl.layoutPending
 const fixed=new Map(pl.pinned)
 for(const [n,b] of pl.completed||[])if(!fixed.has(n))fixed.set(n,Promise.resolve(b))
 pl.layoutPending=(async()=>{
 const short=seconds/count<5,offsets=[0]
 let saved=0
 for(let j=0;j<count;j++){
  const slot=188*Math.max(short?Math.max(12288,Math.ceil(durations[j]*6250)):49152,
    Math.min(66931,Math.ceil((pl.peakRate||0)*durations[j]*1.55/188)))
  const bytes=fixed.has(j)?(await fixed.get(j)).length:slot
  if(!pl.pinned.has(j))saved+=slot-bytes
  offsets.push(offsets[j]+bytes)
 }
 return pl.byteMap={offsets,Size:offsets.at(-1),RunTimeTicks:Math.round(seconds*1e7),saved}
 })()
 return pl.layoutPending
}
function sendOut(res, out) {
  if (!out.body) {
    res.writeHead(204, { 'Cache-Control': 'no-store' });
    return res.end();
  }
  return sendJson(res, out.status, out.body);
}

function infuseEpisode(req,item){
 if(!(item?.Type==="Episode"||item?.Type==="Movie"&&/^tmdb_\d+_movie$/.test(item.Id))||!/Infuse/i.test(req.headers["user-agent"]||""))return;
 if(item.Container==="mp4"&&item.Id.startsWith("hongguo_"))return;
 if(item.Id.includes('_tv_s')&&item.Id.endsWith('_e99999')){item.Name='全集连播';delete item.IndexNumber}
 const path=service.streamPath(item.Id,item.Id,item.Name==="全集连播"?"全集连播.ts":item.Id+".ts");
 item.Path=path;item.MediaSourceCount=1;item.Container="ts";
 item.MediaSources=[{...item.MediaSources?.[0],Id:item.Id,ItemId:item.Id,RunTimeTicks:item.RunTimeTicks,Name:"自动选线",Type:"Default",Protocol:"Http",Path:path,Container:"ts",IsRemote:true,MediaStreams:[],SupportsDirectPlay:true,SupportsDirectStream:true,SupportsTranscoding:false}];
}
module.exports = function routes(r) {
  /* ---------------- 已实现端点（先于通配注册） ---------------- */

  r.add('GET', '/api/emby/System/Info/Public', (req, res) => {
    const info = service.publicInfo();
    log.logResult(req, '握手 System/Info/Public', { status: 200, log: `ServerName=${info.ServerName} Version=${info.Version}` });
    return sendJson(res, 200, info);
  });

  /**
   * GET /System/Info —— 带 token 的完整服务器信息（客户端登录后向它确认"这台服务器有哪些能力"）。
   *
   * **诚实子集**：字段只给面板真有的 —— 面板不是 Emby 服务端，本地库扫描 / 转码 / 自更新 /
   * 自重启等能力一概没有，对应能力位如实 `false`、面板没有对应物的字段（端口 / 唤醒地址等）不回。
   * 取舍与字段清单见 docs/emby-realdevice/20-system-info.md 与 [ADR-0057](docs/adr/0057-emby-system-info-honest-subset.md)。
   *
   * **AccessToken 一律校验、但不比对 `UserId`**（与 `Studios`(14-1) / `Items/Counts`(16-1) 同口径：
   * 无 / 无效 token → 401 纯文本；这是服务器级信息、与具体用户无关）。
   */
  r.add('GET', '/api/emby/System/Info', (req, res) => {
    const denied = service.authorize(req);
    if (denied) {
      log.logResult(req, '服务器信息 System/Info', denied);
      return sendResult(res, denied);
    }
    const info = service.systemInfo(req);
    log.logResult(req, '服务器信息 System/Info', { status: 200, log: `ServerName=${info.ServerName} Version=${info.Version}` });
    return sendJson(res, 200, info);
  });

  /**
   * GET /System/Ping —— 连通性探针（客户端在登录前/后拿它测"这台服务器活着吗"）。
   *
   * 真机实测（见 docs/emby-compat.md「十」#19）：予初Emby / OkEmby / nyamedia 回 **200 纯文本
   * `Emby Server`** 且**免鉴权**（无 / 无效 token 照样 200）；itsmygo 要 token（无 / 无效 → 401 JSON）。
   * 三台主流一致、且这是握手类探针（要求 token 会直接让探针失败），故**豁免 AccessToken**、
   * 照真机原样回常量 `Emby Server`（content-type 取真 Emby 的 `text/plain`；itsmygo 的 401 登记不复刻）。
   */
  r.add('GET', '/api/emby/System/Ping', (req, res) => {
    log.logResult(req, '握手 System/Ping', { status: 200, log: 'Emby Server' });
    return sendBuffer(res, 200, Buffer.from('Emby Server', 'utf8'), 'text/plain; charset=utf-8');
  });

  r.add('POST', '/api/emby/Users/AuthenticateByName', async (req, res) => {
    const body = await readBody(req);
    const out = service.authenticate(req, body);
    log.logResult(req, '登录 Users/AuthenticateByName', out);
    /* 真机的登录错误是**纯文本**（401「无效用户名或密码。请重试。」/ 400「…appName…」），
     * 见 service.authenticate —— sendResult 按 out.text 分两支发。 */
    return sendResult(res, out);
  });

  r.add('GET', '/api/emby/Users/:userId', (req, res, { params }) => {
    /* AccessToken 守卫（见 service.authorize）：无效/缺失一律 401 */
    const denied = service.authorize(req, params.userId);
    if (denied) {
      log.logResult(req, `取用户资料 Users/${params.userId}`, denied);
      return sendResult(res, denied);
    }

    const out = service.getUser(params.userId);
    log.logResult(req, `取用户资料 Users/${params.userId}`, out);
    return sendResult(res, out);
  });

  /* 媒体库列表：每个「启用的」首页插件行 = 一个库（已不再是留白端点） */
  r.add('GET', '/api/emby/Users/:userId/Views', (req, res, { params, query }) => {
    const q = log.queryBrief(query);
    /* AccessToken 守卫（见 service.authorize）：无效/缺失一律 401。
     * **不比对 userId** —— 真机对 Views 不看 UserId（有效 token + 任意 userId 都回 200，
     * 实测见 docs/emby-compat.md「十、#4」），authorize 只验 token 就够。 */
    const denied = service.authorize(req);
    if (denied) {
      log.logResult(req, `媒体库 Users/${params.userId}/Views`, denied, q);
      return sendResult(res, denied);
    }

    const out = service.getViews();
    log.logResult(req, `媒体库 Users/${params.userId}/Views`, out, q + " " + log.countOf(out, "Items"));
    return sendJson(res, out.status, out.body);
  });

  /**
   * 继续观看 —— 客户端 `POST /Sessions/Playing*` 上报的进度落在 `playback` 表里，这条读它。
   *
   * ⚠️ **必须注册在下面 `Users/:userId/Items/:itemId` 之前** —— 两条的路径形状完全一样
   * （`Items/Resume` 会被 `:itemId` 当成一个条目 Id 吞掉）。之前它 501 就是这个原因：
   * 落进 `:itemId` 后 `parseItemId('Resume')` 认不出 → 走 `notImplemented`。
   *
   * 校验账号（回的是**某个账号的观看记录**）：`service.getResume` 内部就校验了，路由层不重复。
   */
  r.add('GET', '/api/emby/Users/:userId/Items/Resume', async (req, res, { params, query }) => {
    const q = log.queryBrief(query);
    const out = await service.getResume(params.userId, req, query);
    log.logResult(req, `继续观看 Users/${params.userId}/Items/Resume`, out, q + " " + log.countOf(out, "Items"));
    return sendJson(res, out.status, out.body);
  });

  /**
   * GET /Studios[?UserId=…&Limit=…] —— 工作室（制片公司 / 电视台）清单
   *
   * **如实回空**。理由见 `service.getStudios`：不是没做，
   * 是**没有片库可枚举** —— 硬凑只会得到一个随榜单波动的假清单，比空更糟。
   * （真机回的是**全库去重清单**：予初Emby 15601 / OkEmby 8181 / nyamedia 1324 条，
   * 且 `Limit` / `SearchTerm` 生效 —— 本面板无片库索引，**不复刻**，见「十、#14」。）
   *
   * **AccessToken 一律校验**（14-1 对齐真机：真机无 token / 无效 token 一律 **401 纯文本**
   * `Access token is invalid or expired.`）。与 `Items`（5-1）/ `Items/Latest`（6-1）同口径 ——
   * 回空也照样校验：正常客户端都带 token，无人被误伤；此前"回空没有数据可保护"故豁免的取向已作废。
   */
  r.add('GET', '/api/emby/Studios', (req, res, { query }) => {
    const q = log.queryBrief(query);
    const denied = service.authorize(req);
    if (denied) {
      log.logResult(req, '工作室 Studios', denied, q);
      return sendResult(res, denied);
    }
    const out = service.getStudios();
    log.logResult(req, '工作室 Studios', out, q + " " + log.countOf(out, "Items"));
    return sendJson(res, out.status, out.body);
  });

  /**
   * GET /Shows/NextUp —— 「接下来看」（SenPlayer 实测在请求该端点，还会带 `SeriesId` 只问一部剧）
   *
   * **端点保留、对外恒空**（ADR-0060）：本路由照旧注册、照旧校验 token，但响应恒为
   * `200 {Items:[], TotalRecordCount:0}` —— 目的是**藏掉**首页那行「接下来看」（它与
   * 「继续观看」重复）。保留而不删路由，是为了老客户端不因 404 报错；**不提供开关**。
   * 取值口径与恢复方式见 `service.getNextUp`。
   * `UserId` 在 **query**（`&UserId=…`），不在路径里 —— 与 `Shows/{Id}/Seasons` 同款。
   *
   * 无路由冲突：这里**没有**裸的 `Shows/:showId` 那条路由（只有 `Shows/:showId/Seasons|Episodes`），
   * 所以 `NextUp` 不会被当成 showId 吞掉；`SeriesId` 是 query 参数，与路由形状无关。
   *
   * **AccessToken 一律校验、但不比对 `UserId`**：无 token → 401 纯文本
   * `Access token is invalid or expired.`；有效 token + 错配 / 不存在的 UserId 照旧 200 ——
   * 与 `Items/Resume` 同口径，见 `service.getNextUp`）。
   */
  r.add('GET', '/api/emby/Shows/NextUp', async (req, res, { query }) => {
    const q = log.queryBrief(query);
    const out = await service.getNextUp(userIdOf(query), req, query);
    log.logResult(req, '接下来看 Shows/NextUp', out, q + " " + log.countOf(out, "Items"));
    return sendJson(res, out.status, out.body);
  });

  /**
   * GET /Items/Counts —— 全库各类条目数量（SenPlayer 实测在请求该端点）
   *
   * **`MovieCount` / `SeriesCount` 取自首页插件申报的库总数、`EpisodeCount` 取自剧库行申报的集数**，
   * 其余 11 个字段回 0＝"数不出来"
   * （口径见 `service.getItemCounts` —— 面板没有片库索引，只有插件申报的库规模可用；拿"上游榜单
   * 总数"当库规模才是编数据，那是两回事）。
   *
   * 无路由冲突：条目详情那条是 `Users/:userId/Items/:itemId`，**没有**裸的 `Items/:itemId`，
   * 所以 `Counts` 不会被当条目 Id 吞掉（⚠️ 但 `Users/:userId/Items/Resume` 曾被这种
   * 同形状路由吞掉 —— 以后若新增 `Items/{Id}` 之类，需把这条挪到前面）。
   * **AccessToken 一律校验、但不比对 `UserId`**（16-1 起对齐真机：真机无 token / 无效 token
   * 一律 **401 纯文本** `Access token is invalid or expired.`；有效 token + 错配 / 不存在的
   * UserId 照旧 200）。与 `Studios`（14-1）同口径 —— 回空也照样校验；此前"回空没有数据可保护"
   * 故豁免的取向已作废。计数是内容数据、与用户无关。
   */
  r.add('GET', '/api/emby/Items/Counts', (req, res, { query }) => {
    const q = log.queryBrief(query);
    const denied = service.authorize(req);
    if (denied) {
      log.logResult(req, '条目计数 Items/Counts', denied, q);
      return sendResult(res, denied);
    }
    const out = service.getItemCounts();
    log.logResult(req, '条目计数 Items/Counts', out, q);
    return sendJson(res, out.status, out.body);
  });

  /* 条目列表：列表数据由首页模块决定（认 ParentId=<库Id>）；收藏/已播放如实空；其余查询如实空 */
  r.add('GET','/api/emby/Items',async(req,res,{query})=>{
 const denied=service.authorize(req);if(denied)return sendResult(res,denied);
 if(guard.enabled(req)&&query.get('SearchTerm'))earlyMovie(req,query.get('SearchTerm'))
 const out=await service.getItems(req,query.get('UserId'),query);guard.clean(req,out,query);service.applyUserData(out,query.get('UserId'),req);return sendJson(res,out.status,out.body)
 });
  r.add('GET', '/api/emby/Users/:userId/Items', async (req, res, { params, query }) => {
    const q = log.queryBrief(query);
    /* AccessToken **一律校验**（5-1 对齐真机：真机对 Items 的任何查询无 token 都是 401 纯文本，
     * 不分"回空/出数据"支路 —— 正常客户端都带 token，无人被误伤；
     * 「收藏」后续实现出真数据时本就要校验，口径不变）。
     * **只验 token、不比对 UserId**（5-2 对齐真机：真机对 Items 不校验 UserId，
     * 合法但不存在的 UserId + 有效 token → 200 照回数据）。 */
    const denied = service.authorize(req);
    if (denied) {
      log.logResult(req, `条目列表 Users/${params.userId}/Items`, denied, q);
      return sendResult(res, denied);
    }

    if(guard.enabled(req)&&query.get('SearchTerm'))earlyMovie(req,query.get('SearchTerm'))
    const out = await service.getItems(req, params.userId, query);guard.clean(req,out,query);
    service.applyUserData(out, params.userId, req);
    log.logResult(req, `条目列表 Users/${params.userId}/Items`, out, q + " " + log.countOf(out, "Items"));
    return sendJson(res, out.status, out.body);
  });

  /**
   * 最新条目（VidHub 首页每一行都靠它）—— **回的是裸数组**，不是 `QueryResult`。
   *
   * ⚠️ **必须注册在下面 `Users/:userId/Items/:itemId` 之前** —— 两条路径形状一样，
   * `Items/Latest` 会被 `:itemId` 当成一个条目 Id 吞掉，然后 501（`Items/Resume` 曾因同样的路由顺序被吞掉）。
   *
   * 内容由首页模块决定（见 `service.getLatest`）：emby 层不排序、不筛"入库时间"。
   */
  r.add('GET', '/api/emby/Users/:userId/Items/Latest', async (req, res, { params, query }) => {
    const q = log.queryBrief(query);
    /* AccessToken **一律校验**、**不比对 UserId** —— 与 `Items` 同口径（6-1/6-2 对齐真机，
     * 见 #5 的 5-1/5-2：无 token 一律 401；合法但不存在的 UserId + 有效 token → 200）。 */
    const denied = service.authorize(req);
    if (denied) {
      log.logResult(req, `最新条目 Users/${params.userId}/Items/Latest`, denied, q);
      return sendResult(res, denied);
    }

    const out = await service.getLatest(query);guard.clean(req,out,query);
    service.applyUserData(out, params.userId, req);
    log.logResult(req, `最新条目 Users/${params.userId}/Items/Latest`, out, q + " " + log.countOf(out, "items"));
    return sendJson(res, out.status, out.body);
  });

  /* 季列表：只认剧的 Id（{域}_{编号}_tv）；UserId 在 query 里，只当进度兜底（真机不校验它，见指南「十」#7-2） */
  r.add('GET', '/api/emby/Shows/:showId/Seasons', async (req, res, { params, query }) => {
    const q = log.queryBrief(query);
    /* AccessToken 守卫（见 service.authorize）：无效/缺失一律 401 */
    const denied = service.authorize(req);
    if (denied) {
      log.logResult(req, `季列表 Shows/${params.showId}/Seasons`, denied, q);
      return sendResult(res, denied);
    }

    const out = await service.getSeasons(params.showId);
    service.applyUserData(out, userIdOf(query), req);
    log.logResult(req, `季列表 Shows/${params.showId}/Seasons`, out, q + " " + log.countOf(out, "Items"));
    return sendJson(res, out.status, out.body);
  });

  /* 分集列表：只认剧的 Id + SeasonId（{域}_{编号}_tv_s{n}），其余回空 */
  r.add('GET', '/api/emby/Shows/:showId/Episodes', async (req, res, { params, query }) => {
    const q = log.queryBrief(query);
    /* AccessToken 守卫（见 service.authorize）：无效/缺失一律 401。
     * **只验 token、不比对 UserId**（8-2 起对齐真机）：真机在「有效 token + 不存在/不匹配的 UserId」
     * 下仍回 200，故 `UserId` 降为**进度兜底**（`applyUserData` 按 token 解出的账号补进度，认不出才用它）。 */
    const denied = service.authorize(req);
    if (denied) {
      log.logResult(req, `分集列表 Shows/${params.showId}/Episodes`, denied, q);
      return sendResult(res, denied);
    }

    let out = await service.getEpisodes(params.showId, seasonIdOf(query));
    if(guard.enabled(req)&&req.socket.localPort===18086&&/^hongguo_\d+_tv(?:_s1)?$/.test(params.showId)){
      const sid=params.showId.replace(/_s1$/,'')
      const list=out.body?.Items||[]
      const known=service.verifiedSeason(sid,1)
      // Keep known entries browsable during a transient empty/partial reply.
      if(known.length&&(!list.length||list.every(x=>x.publicOnly)||list.every(x=>x.bundleOnly)&&known.some(x=>!x.Id.endsWith('_e99999')))){
        out={status:200,body:{Items:known,TotalRecordCount:known.length},log:'verified short drama fallback'}
      }
    }
    if(/Infuse/i.test(req.headers["user-agent"]||"")&&out.body?.Items?.some(ep=>ep.bundleOnly||ep.publicOnly)){
 const only=new Set(out.body.Items.filter(ep=>ep.bundleOnly||ep.publicOnly).map(ep=>ep.SeasonId));
 out.body.Items=out.body.Items.filter(ep=>ep.bundleOnly||ep.publicOnly||!only.has(ep.SeasonId));out.body.TotalRecordCount=out.body.Items.length;
}
guard.clean(req,out,query);
if(guard.enabled(req)&&req.socket.localPort===18086&&out.body?.Items?.length){
 const shows=new Map()
 for(const ep of out.body.Items){
   if(!ep.SeriesId||ep.publicOnly)continue
   if(!shows.has(ep.SeriesId))shows.set(ep.SeriesId,new Map(require('./series-index').query('select id,duration from episodes where sid=? and ok=1',ep.SeriesId).map(x=>[x.id,x])))
   const index=shows.get(ep.SeriesId).get(ep.Id)
   if(index?.duration>0)ep.RunTimeTicks=Math.round(index.duration*1e7)
 }
}
for(const ep of out.body?.Items||[])infuseEpisode(req,ep);
    service.applyUserData(out, userIdOf(query), req);
    warmEpisode(req,out.body?.Items);log.logResult(req, `分集列表 Shows/${params.showId}/Episodes`, out, q + " " + log.countOf(out, "Items"));
    return sendJson(res, out.status, out.body);
  });

  /* 单条详情：认本面板发出去的条目 Id（前缀归元数据域）与首页库 Id（`mbphome_…`，见 service.getViewItem）；
   * 认不出的（如 Items/Resume）走 501 */
  r.add('GET', '/api/emby/Users/:userId/Items/:itemId', async (req, res, { params, query, pathname }) => {
    const q = log.queryBrief(query);
    /* AccessToken 守卫（见 service.authorize）：无效/缺失一律 401。
     * **只验 token、不比对 UserId**（10-1 起对齐真机）：真机在「有效 token + 不存在/不匹配的 UserId」
     * 下仍回 200，故 `UserId` 只当参数（进度由 `applyUserData` 按 token 解出的账号补）。 */
    const denied = service.authorize(req);
    if (denied) {
      log.logResult(req, `条目详情 Users/…/Items/${params.itemId}`, denied, q);
      return sendResult(res, denied);
    }

    /* 首页那行库（`mbphome_…`）不是「条目」，但客户端（实测 RodelPlayer）会把它当条目点开、
     * 先要它的详情：回 `Views` 里**同一份**库条目 DTO，客户端随后用 `ParentId` 列内容。
     * 判据（前缀只在 home 定义一次）与「查不到 → 404」都在 `service.getViewItem()` 里。 */
    const view = service.getViewItem(params.itemId);
    if (view) {
      log.logResult(req, `首页库详情 Users/…/Items/${params.itemId}`, view, q);
      return sendResult(res, view);
    }

    if (!metaBridge.parseItemId(params.itemId)) return notImplemented(req, res, { pathname, query });

    /* `MediaSources[].Path` 给**相对路径**（`/Items/…/Stream/…`，见 `service.streamPath`）—— 客户端把它
     * 拼在自己的 base 之后（base 已含 `/emby`），所以**不需要**把本请求的 Host / 协议传进去。
     * 但**字幕流的 `DeliveryUrl` 要带 token**（客户端原样发送、不自己追加，见 emby-realdevice #23-5），
     * 所以把本请求的 access token 传进去（同 `getPlaybackInfo`）。 */
    const movie=/^tmdb_\d+_movie$/.test(params.itemId)&&[18086,18088].includes(req.socket.localPort)&&/Infuse/i.test(req.headers["user-agent"]||"");
    const cached=movie&&(health.recall(params.itemId)||require('./movie-index').recall(params.itemId));
    if(movie&&guard.status(params.itemId)===1)warmEpisode(req,[{Id:params.itemId}]);
    let out;
    if(cached?.length||movie&&guard.status(params.itemId)===1){
      const q=new URLSearchParams({Ids:params.itemId,IncludeItemTypes:'Movie',Recursive:'true',ParentId:require('./home').viewId('tmdb','movies_index')});
      const dto=(await service.getItems(req,params.userId,q)).body?.Items?.[0];
      if(dto)out={status:200,body:dto,log:'cached movie'}
    }
    if(guard.enabled(req)&&params.itemId.includes('_tv')&&(req.socket.localPort===18088||params.itemId.includes('_e')&&guard.status(params.itemId)===1)){
 const dto=service.verifiedEntry(params.itemId)
 if(dto){
   out={status:200,body:dto,log:'verified TV'}
   if(dto.Type==='Episode'&&req.socket.localPort===18086&&foreground(dto.Id)){
    // Debounce rapid metadata walks. Do not start every episode in a list.
    previewEpisode(req,dto)
   }
 }
 }
 if(!out)out=await service.getItem(params.itemId, service.tokenFrom(req).token);
    if(guard.enabled(req)&&guard.media(params.itemId)&&out.status===200&&!out.body?.MediaSources?.length){
      guard.miss(params.itemId,'no-source');out.body={...out.body,Name:out.body.Name+' · 暂无线路',MediaSources:[],MediaSourceCount:0,CanPlay:false,PlayAccess:'None',LocationType:'Virtual',IsMissing:true,Overview:'暂时没有可用线路，已安排自动复检。 '+(out.body.Overview||'')};delete out.body.Path
    }
    if(out.body?.MediaSources?.length){out.body=Object.assign({},out.body);infuseEpisode(req,out.body)}
 if(req.socket.localPort===18086&&out.body?.Type==='Series')try{require('./series-index').queue(params.itemId,out.body.Name,'详情',98)}catch{}
    service.applyUserData(out, params.userId, req);
    log.logResult(req, `条目详情 Users/…/Items/${params.itemId}`, out, q + (out.body && out.body.MediaBridgeSource ? " 源=" + out.body.MediaBridgeSource.Site : ""));
    return sendJson(res, out.status, out.body);
  });

  /* 播放信息：客户端点播放前必来，返回版本清单（Path 指向下面的 Stream 端点，不带时效地址） */
  r.add('POST', '/api/emby/Items/:itemId/PlaybackInfo', async (req, res, { params, query }) => {
    const q = log.queryBrief(query);
    /* AccessToken 守卫（见 service.authorize）：无效/缺失一律 401。
     * **只验 token、不比对 UserId**（11-1 起对齐真机）：虽为 POST，但本端点只**返回版本清单**、
     * 不写用户私有数据；真机在「有效 token + 不存在/不匹配的 UserId」下仍回 200，故 `UserId` 只当参数。 */
    const denied = service.authorize(req);
    if (denied) {
      log.logResult(req, `播放信息 Items/${params.itemId}/PlaybackInfo`, denied, q);
      return sendResult(res, denied);
    }

    const movieAuto=/^tmdb_\d+_movie$/.test(params.itemId)&&[18086,18088].includes(req.socket.localPort)&&/Infuse/i.test(req.headers["user-agent"]||"");
    const auto=movieAuto||!/^hongguo_\d+_tv_s1_e1$/.test(params.itemId)&&metaBridge.parseItemId(params.itemId)?.episode!=null&&/Infuse/i.test(req.headers["user-agent"]||"");
    let layout,fast,guardedTS=false; if(guard.enabled(req)&&guard.media(params.itemId)){
     const key=streamKey(req,params.itemId),old=serveDirectVideo.cache?.get(key)
     const mode=old?.until>Date.now()&&!old.out.unstable?'warm':serveDirectVideo.pending?.has(key)?'pending':'cold'
     const t0=Date.now()
     demand={id:params.itemId,until:t0+20000}
     health.prioritize(25000)
     const ready=await waitReady(req,params.itemId)
     if(ready?.playlist){
      const current={Id:params.itemId}
      service.applyUserData({body:current},null,req)
      const pos=Number(current.UserData?.PlaybackPositionTicks||0)/1e7
      if(Math.abs(pos-(ready.playlist.resumeSec||0))>3){
       ready.playlist.resumeSec=pos
       ready.playlist.resumeParts=null
      }
     }
     console.log('V8 playback',params.itemId,mode,Date.now()-t0,ready?'ok':'failed')
     guardedTS=!!ready?.playlist
     if(guardedTS){
      const pl=ready.playlist
      pl.playedLocally=true
      if(pl.indexBroken&&!pl.readers){pl.indexDecision=null;pl.indexTask=null;pl.indexBroken=false}
      // If the audit finished while a prior search was preparing this item,
      // reconsider eligibility once, before committing to a byte layout.
      ensureIndex(ready,req.socket.localPort,params.itemId,true)
      fast=await indexed.choose(ready)
      layout=fast||await startupMap(pl)
      pl.contentType=fast?'mkv':'ts'
      if(fast&&pl.resumeSec>1){
        // Read at the saved position while Infuse opens the header.
        const start=fast.ms.findIndex(t=>t>pl.resumeSec*1000)-1
        if(start>2&&start<fast.count)fast.read(start).catch(()=>{})
      }
      console.log('V11 saved',params.itemId,layout?.saved||0)
      if(timings.size>=80)timings.delete(timings.keys().next().value)
      timings.set(streamKey(req,params.itemId),{t0,ms:Date.now()-t0,mode,format:fast?'mkv':'ts'})
     }
     if(!ready){const unavailable={MediaSources:[],ErrorCode:'NoCompatibleStream'};log.logResult(req,'播放信息 Items/'+params.itemId+'/PlaybackInfo',{status:200,log:'no compatible stream'},' MediaSources=0');return sendJson(res,200,unavailable)}
    }
    const out=(guardedTS||auto)?{status:200,body:{MediaSources:[{}],PlaySessionId:require("crypto").randomBytes(16).toString("hex")}}:await service.getPlaybackInfo(params.itemId, service.tokenFrom(req).token);
    if(out.body?.MediaSources?.[0]?.Container!=="mp4"&&out.body?.MediaSources?.length&&(movieAuto||metaBridge.parseItemId(params.itemId)?.episode!=null)&&/Infuse/i.test(req.headers["user-agent"]||"")){
     const ep={Type:movieAuto?"Movie":"Episode",Id:params.itemId,MediaSources:out.body.MediaSources};service.applyUserData({body:ep},null,req);infuseEpisode(req,ep);
     const src=ep.MediaSources[0];
     if(layout){src.Size=layout.Size;src.RunTimeTicks=layout.RunTimeTicks;src.Bitrate=Math.round(layout.Size*8e7/layout.RunTimeTicks)}
     if(fast){
       src.Container='mkv'
       src.Path=service.streamPath(ep.Id,ep.Id,ep.Id+'.mkv')
       src.MediaStreams=[{Type:'Video',Index:0,Codec:'h264',Width:fast.width,Height:fast.height,IsDefault:true,IsExternal:false},{Type:'Audio',Index:1,Codec:'aac',IsDefault:true,IsExternal:false}]
     }
     src.RequiredHttpHeaders={};src.DirectStreamUrl="/videos/"+encodeURIComponent(ep.Id)+"/stream."+src.Container+"?MediaSourceId="+encodeURIComponent(ep.Id)+"&Static=true&api_key="+encodeURIComponent(service.tokenFrom(req).token);
     out.body.MediaSources=[src];out.log="Infuse auto";if(movieAuto)warmEpisode(req,[ep]);
    }
    log.logResult(req, `播放信息 Items/${params.itemId}/PlaybackInfo`, out, q + " " + log.countOf(out, "MediaSources"));
    return sendJson(res, out.status, out.body);
  });

  /**
   * 渠道 ①：`MediaSource.Path` 指向的端点 —— 形状 `/Stream/{token}[/{文件名}]`（见 `service.streamPath`）。
   * `token` 是 base64url 的版本 Id（自带站点/线路/vod）；**末段文件名只为版本行副标题存在**：
   * 客户端会把 Path 解码后取「最后一个 `/` 之后」当副标题，所以那里放集名，而不是源路径里的 `8471.html`。
   * 注册两条（带文件名 / 不带）共用同一处理。
   */
  const streamByPath = async (req, res, { params }) => {
    /* AccessToken 守卫（见 service.authorize）：无效/缺失一律 401。
     * **只验 token、不比对 UserId**（#12-1 起对齐真机）：真机在「有效 token + 不匹配 / 不存在 / 非 Guid
     * 的 UserId」下照样出字节，故 query 里的 `UserId` 只当参数。 */
    const denied = service.authorize(req);
    if (denied) {
      log.logResult(req, `拉流 Items/${params.itemId}/Stream`, denied);
      return sendResult(res, denied);
    }

    const autoPath=guard.enabled(req)&&guard.media(params.itemId)&&Buffer.from(params.itemId).toString('base64url')===params.token
    if(autoPath)return serveDirectVideo(req,res,{params:{itemId:params.itemId,file:params.file?.endsWith('.mkv')?'stream.mkv':'stream.ts'},query:new URLSearchParams({MediaSourceId:params.itemId}),pathname:''})
    const src = service.decodeSourceToken(params.token);
    if (!src) {
      console.log(`  ✘ emby 拉流 Items/${params.itemId}/Stream → HTTP 400  token 认不出：[redacted]${log.clientTag(req)}`);
      return sendJson(res, 400, {
        error: '路径里的 token 认不出（应是 base64url 的、以 mbp: 开头的版本 Id）',
      });
    }
    const out = await service.resolveStream(params.itemId, src, req);
    return serveStream(req, res, out, `Items/${params.itemId}/Stream`);
  };
  r.add('GET', '/api/emby/Items/:itemId/Stream/:token', streamByPath);
  r.add('GET', '/api/emby/Items/:itemId/Stream/:token/:file', streamByPath);

  /* 渠道 ①'：老的 `?src=&vod=` 形状 —— 不再写进 `Path`，留着手工调试（文档里那条实测走的就是它）。 */
  r.add('GET', '/api/emby/Items/:itemId/Stream', async (req, res, { params, query }) => {
    /* AccessToken 守卫（见 service.authorize）：无效/缺失一律 401。**只验 token、不比对 UserId**（#12-1） */
    const denied = service.authorize(req);
    if (denied) {
      log.logResult(req, `拉流 Items/${params.itemId}/Stream`, denied);
      return sendResult(res, denied);
    }

    const out = await service.resolveStream(params.itemId, query.get('src'), req);
    return serveStream(req, res, out, `Items/${params.itemId}/Stream`);
  });

  /**
   * 渠道 ②：Emby 的标准直连端点 —— **客户端真正走的**是这条
   *   `GET /videos/{ItemId}/stream.mkv?Static=true&MediaSourceId=<版本 Id>&PlaySessionId=…&api_key=…`
   * （实测日志 emby#39~#45），而**不是**上面那条 Path。缺了它播放一律 501，客户端只会反复重试。
   *
   * `MediaSourceId` 自带站点/线路/vod（**压缩后 base64url 编在 Id 里**，见 service.mbpSourceId），所以这里没有额外参数；
   * `Static=true` 表示要直连（不转码），与一律 302 的语义一致。
   * `:file` 只认 `stream` / `stream.<扩展名>`（后缀来自 `MediaSource.Container`）；`original.mkv` 之类
   * 没在任何日志里出现过，仍按「未实现」记日志 + 501，不提前猜。
   */
  // One resolved stream is shared by PlaybackInfo, direct URL, Path and range retries.
  const guard=require('./playback-guard')
  const indexed=require('./speed-view')
  const timings=new Map();const streamKey=(req,id)=>JSON.stringify([req.socket.localPort,req.headers.host,req.headers['user-agent'],id,id])
  // A search or prefetch HTTP socket may be closed before source lookup
  // finishes. Capture the already-authorized listener before the first await.
  function eligibleForIndex(id) {
    try{
     const item=id.endsWith('_movie')?
       require('./movie-index').open().prepare("select 1 from checks where id=? and ok=1 and reason='三段通过'").get(id):
       require('./series-index').one("select 1 from episodes where id=? and ok=1 and reason='三段通过'",id)
     return !!item
    }catch{return false}
  }
  function ensureIndex(out,port,id,requested) {
    const pl=out?.playlist
    if(!pl?.pinned||pl.indexTask||pl.indexDecision!==undefined||pl.indexBroken||
       pl.contentType==='ts'||pl.byteMap||pl.started||pl.indexStarted||out.unstable||
       ![18086,18088].includes(port)||!eligibleForIndex(id))return
    if(requested){
     console.log('V25 early',id,'late eligible')
     pl.preparingPreview=false
    }
    indexed.begin(out,port)
  }
  async function prepare(req,id){
   const port=req.socket.localPort,canIndex=guard.enabled(req)&&guard.media(id)
   const k=streamKey(req,id),cache=serveDirectVideo.cache ||= new Map(),pending=serveDirectVideo.pending ||= new Map()
   const cached=cache.get(k)
   if(cached&&(cached.until>Date.now()||cached.out.playlist?.readers)&&!cached.out.unstable)return cached.out
   if(pending.has(k))return pending.get(k)
   if(guard.status(id,true)<0&&!(demand?.id===id&&demand.until>Date.now()&&guard.retry(id)))return null
   let work
   work=(async()=>{
    let out
    try{
     // Server-local indicators, independent of the user-supplied URL or headers.
     req.isRequestedPlayback=()=>demand?.id===id&&demand.until>Date.now()
     req.verifiedInfusePort=canIndex?port:null
     req.mayReadAhead=()=>foreground(id)
     out=await service.resolveStream(id,id,req)
     if(!out?.playlist&&!out?.relay&&!out?.stream){
      guard.miss(id,out?.status===404?'no-source':'no-stream');return null
     }
     if(out.playlist){
      const ep={Id:id};service.applyUserData({body:ep},null,req)
      out.playlist.resumeSec=(ep.UserData?.PlaybackPositionTicks||0)/1e7
      out.movieId=id
      const speculative=!req.isRequestedPlayback()&&req.method!=='POST'
      out.playlist.mayReadAhead=()=>foreground(id)
      out.playlist.priorityRead=()=>demand?.id===id&&demand.until>Date.now()
      if(foreground(id)&&out.playlist.text.includes('#EXTINF'))prime(out.playlist,port,id,speculative)
      if(cache.size>=3&&!cache.has(k)){
       const candidates=[...cache].filter(([,v])=>!v.out.playlist?.readers)
       const old=candidates.find(([,v])=>v.out.playlist?.preparingPreview&&!v.out.playlist?.playedLocally&&v.out.movieId!==demand?.id)||candidates.find(([,v])=>v.out.movieId!==demand?.id)
       if(old)cache.delete(old[0]);else if(cache.size>=6)return null
      }
      out.playlist.preparingPreview=!(demand?.id===id&&demand.until>Date.now())
      if(canIndex)ensureIndex(out,port,id,false)
      cache.set(k,{out,until:Date.now()+120000})
     }
     guard.pass(id);return out
    }catch(e){guard.miss(id,'resolution');return null}
   })()
   pending.set(k,work)
   try{return await work}finally{if(pending.get(k)===work)pending.delete(k)}
  }
  async function waitReady(req,id){
   let timer
   try{return await Promise.race([prepare(req,id),new Promise(resolve=>{timer=setTimeout(()=>{console.log('Infuse preparation timeout',id);resolve(null)},24000);timer.unref()})])}
   finally{clearTimeout(timer)}
  }
  function prime(pl,port,id,speculative=false){
  if(pl.warm)return
  const urls=pl.text.split(/\r?\n/).map(x=>x.trim()).filter(x=>x&&!x.startsWith('#'))
  const ds=Array.from(pl.text.matchAll(/#EXTINF:([0-9.]+)/g),x=>Number(x[1]))
  if(!urls.length||ds.length!==urls.length)return
  let max=0,seconds=0
  while(max<Math.min(32,urls.length)&&seconds<112)seconds+=ds[max++]
  const shortEpisode=ds.reduce((a,b)=>a+b,0)<=200&&urls.length<=55
  if(shortEpisode)max=urls.length
  // A GET caused by a thumbnail walk should not trigger 32 extra segments.
  // Only use this small window when there was no explicit play.
  const small=speculative&&id.includes('_tv_s')&&!pl.text.includes('#EXT-X-DISCONTINUITY')
  if(small)max=Math.min(max,6)
  const warm=pl.warm=new Map(),started=Date.now()
  let next=0,size=0
  async function fill(){
   while(foreground(id)&&next<max&&size<(shortEpisode?22000000:14500000)&&Date.now()-started<14000){
    const n=next++
    if(pl.pinned?.has(n))continue
    try{
     const u=new URL(urls[n]);if(!u.pathname.startsWith('/api/emby/hls/'))break
     const f=n===3&&pl.early||require('./segment-cache')(port,u,pl.rows?.[n],false,()=>demand?.id===id&&demand.until>Date.now())
     warm.set(n,f);const b=await f;size+=b.length
     if(!pl.layoutPending)(pl.completed ||= new Map()).set(n,b)
    }catch{warm.delete(n);break}
   }
  }
  // Keep at most three speculative reads at once. Lower bitrate material needs
  // more chunks to satisfy the player's first buffer, under the same byte budget.
  Promise.all(small?[fill()]:[fill(),fill(),fill()]).catch(()=>{})
 }
 let busy=false,lastWarm=0
 const recentViews=new Map()
 function previewEpisode(req,dto){
  const id=dto.Id,now=Date.now()
  if(!guard.media(id)||demand?.until>now||!health.recall(id)?.length)return
  const prev=recentViews.get(id)
  if(recentViews.size>=100)recentViews.clear()
  recentViews.set(id,now)
  if(prev&&now-prev<1800&&now-lastWarm>3500&&!busy)warmEpisode(req,[dto])
 }
 function earlyMovie(req,term){
  if(term.length<2||term.length>80||busy)return
  try{
   const map=require('./t2s.json'),normalized=Array.from(term.trim(),x=>map[x]||x).join('')
   const found=require('./movie-index').open().prepare("select m.id from movies m join checks c using(id) where m.title=? collate nocase and c.ok=1 and c.reason='三段通过' limit 2").all(normalized)
   if(found.length!==1||!/^tmdb_\d+_movie$/.test(found[0].id))return
   warmEpisode(req,[{Id:found[0].id}])
  }catch{}
 }
 function warmEpisode(req,items){
 if(busy||!items?.length||!/Infuse/i.test(req.headers["user-agent"]||""))return;
 const ep=items.filter(x=>x.UserData?.PlaybackPositionTicks>0).sort((a,b)=>String(b.UserData.LastPlayedDate).localeCompare(String(a.UserData.LastPlayedDate)))[0]||items.find(x=>x.Name==="全集连播")||items.find(x=>!x.UserData?.Played);
 if(!ep||Date.now()-lastWarm<4000||!foreground(ep.Id))return;
 const id=ep.Id,port=req.socket.localPort,cache=serveDirectVideo.cache ||=new Map(),pending=serveDirectVideo.pending ||=new Map();
 const k=JSON.stringify([port,req.headers.host,req.headers["user-agent"],id,id]);
 if(cache.get(k)?.until>Date.now()||pending.has(k))return;
 busy=true;lastWarm=Date.now();console.log("VODtime warm",id);
 if(guard.enabled(req)&&guard.media(id)&&guard.status(id)<0){busy=false;return}
 const shared=guard.enabled(req)&&guard.media(id);if(shared)health.prioritize(7000)
 const work=shared?prepare(req,id):service.resolveStream(id,id,req);if(!shared)pending.set(k,work);
 work.then(async out=>{
 if(!out?.playlist||shared)return;
 if(!cache.has(k)&&cache.size>=3)cache.delete(cache.keys().next().value);
 out.movieId=ep.Id;out.playlist.resumeSec=(ep.UserData?.PlaybackPositionTicks||0)/1e7;
 cache.set(k,{out,until:Date.now()+120000});
 const pl=out.playlist,lines=pl.text.split(/\r?\n/).filter(x=>x.trim()&&!x.startsWith("#"));
 if(!lines.length||!lines.every(x=>new URL(x).pathname.startsWith("/api/emby/hls/")))return;
 const read=n=>pl.pinned?.get(n)||require("./segment-cache")(port,new URL(lines[n]),pl.rows?.[n]);
 const warm=pl.warm=new Map();let size=0,next=0;
 const last=lines.length-1;const tail=read(last);warm.set(last,tail);tail.catch(()=>warm.delete(last));
 async function worker(){while(next<Math.min(20,lines.length)&&size<18000000&&Date.now()-lastWarm<18000){
 const n=next++,p=read(n);warm.set(n,p);try{size+=(await p).length}catch{warm.delete(n);return}}}
 await Promise.all(Array.from({length:4},worker));console.log("VODtime ready",next,size)
 }).catch(()=>{}).finally(()=>{busy=false;if(pending.get(k)===work)pending.delete(k)})
 }
  const serveDirectVideo = async (req, res, { params, query, pathname }) => {
    /* AccessToken 守卫（见 service.authorize）：无效/缺失一律 401。**只验 token、不比对 UserId**（#12-1） */
    const denied = service.authorize(req);
    if (denied) {
      log.logResult(req, `拉流 videos/${params.itemId}/${params.file}`, denied);
      return sendResult(res, denied);
    }

    if (!/^stream(\.[a-z0-9]+)?$/i.test(params.file)) return notImplemented(req, res, { pathname, query });

    if(guard.enabled(req)&&guard.media(params.itemId)&&(!query.get('MediaSourceId')||query.get('MediaSourceId')===params.itemId)){
     const prev=serveDirectVideo.cache?.get(streamKey(req,params.itemId)),range=req.headers.range
     if(!foreground(params.itemId)&&!prev&&!serveDirectVideo.pending?.has(streamKey(req,params.itemId))){
      // Defer speculative reads briefly when Infuse is starting a different item.
      for(let n=0;n<10&&!foreground(params.itemId)&&!res.destroyed;n++)await new Promise(r=>setTimeout(r,150))
      if(res.destroyed)return
     }
     const out=prev?.out.unstable&&prev.until>Date.now()&&range&&!/^bytes=0-/.test(range)?prev.out:await prepare(req,params.itemId)
     if(!out)return sendJson(res,503,{error:'暂无可用线路，正在复检'})
     if(res.destroyed)return
     const rec=serveDirectVideo.cache?.get(streamKey(req,params.itemId))
     if(out.playlist&&rec?.out===out){
      const pl=out.playlist;pl.readers=(pl.readers||0)+1
      rec.until=Date.now()+120000
      res.once('close',()=>{pl.readers--;rec.until=Date.now()+120000})
     }
     const pl=out.playlist,trace=timings.get(streamKey(req,params.itemId))
     if(pl){
       const ext=String(params.file||'stream').toLowerCase()
       if(ext==='stream.mkv'||ext==='stream'&&pl.contentType!=='ts'){
          // The native client may probe the stream before PlaybackInfo.
          // Use the same file mapping for its future ranges and play request.
          ensureIndex(out,req.socket.localPort,params.itemId,false)
          const view=await indexed.choose(out)
          if(res.destroyed)return
          if(view){
            pl.contentType='mkv'
            if(!pl.indexStarted)console.log('V19 first',out.movieId,ext,trace?.mode||'preview')
            pl.indexStarted=true
            return indexed.serve(req,res,out,view,trace)
          }
       }
       if(trace?.format==='mkv')console.log('V19 trace',out.movieId,'ts-request',ext)
       if(ext==='stream'&&!pl.indexTask)pl.contentType='ts'
       out.trace=trace
     }
     return serveStream(req,res,out,'videos/'+params.itemId+'/stream')
    }
    const cache=serveDirectVideo.cache ||= new Map();const k=JSON.stringify([req.socket.localPort,req.headers.host,req.headers["user-agent"],params.itemId,query.get("MediaSourceId")]);const hit=cache.get(k);if(hit&&hit.until>Date.now()&&!(hit.out.unstable&&(!req.headers.range||/^bytes=0-/.test(req.headers.range)))){console.log("VODtime hit");return serveStream(req,res,hit.out,"cached video")}const pending=serveDirectVideo.pending ||= new Map();let task=pending.get(k);if(!task){task=service.resolveStream(
      params.itemId,
      query.get("MediaSourceId"),
      req // 由本跳的 Host 推 clientHost / origin：本地实例回的是回环地址，插件拿它拼成客户端够得着的
    );
    pending.set(k,task)}let out;try{out=await task}finally{pending.delete(k)}
    if(out.playlist){out.movieId=params.itemId;const ep={Id:params.itemId};service.applyUserData({body:ep},null,req);out.playlist.resumeSec=(ep.UserData?.PlaybackPositionTicks||0)/10000000;if(cache.size>=3)cache.delete(cache.keys().next().value);cache.set(k,{out,until:Date.now()+120000})}return serveStream(req, res, out, `videos/${params.itemId}/${params.file}`);
  };
  /* 路径字面段**不区分大小写**（见 `core/router.js`），所以官方的大写 `Videos` 与早期实录的小写
   * `videos` 由这一条一并认下 —— 此前要重复注册两条（Lumenic/1.0.0 打大写先白吃一个 501）。 */
  r.add('GET', '/api/emby/videos/:itemId/:file', serveDirectVideo);

  /**
   * 字幕内容：`GET /Videos/{ItemId}/{MediaSourceId}/Subtitles/{Index}/Stream.{Format}`
   * （**Emby 标准**的字幕取用形状，见 emby-realdevice #23）。
   *
   * 客户端在版本里认出 `Type:'Subtitle'` 的轨（那是字幕插件 `tracks` 申报、面板挂上去的）后打这条：
   * `{MediaSourceId}` = 版本 Id（载荷 `s` 字段里编着"流序号 → 字幕 ref"）、`{Index}` = 那轨的
   * `MediaStreams[].Index`。面板取出 `ref` 交给字幕插件 `fetch` 取内容后回**字节**
   * （`Content-Type` 优先取插件给的，见 `service.getSubtitle`）。
   *
   * 路由**不支持段内** `Stream.:format`（见 `core/router.js`），故按 `serveDirectVideo` 的老范式：
   * `:file` 收成**整段**，这里用正则校验 `Stream.{srt|subrip|ass|ssa|vtt|webvtt}`，其余（`original.srt` 之类）
   * 仍按「未实现」记日志 + 501，不提前猜。`subrip` / `webvtt` 是 Emby 对 SRT / VTT 的内部名 ——
   * 面板给版本里的字幕流申报的 `Codec` 就是它们（见 service.SUBTITLE_CODEC），客户端会把 `Codec`
   * 原样拼回 URL，故一并认下。`Videos` 字面段**大小写不敏感**，官方大写与早期小写一并认下。
   *
   * Emby 官方还有一条带起播位置的变体 `…/Subtitles/{Index}/{StartPositionTicks}/Stream.{Format}`：
   * **一并注册**（同一处理，`StartPositionTicks` 忽略 —— 面板回的是整段字幕，裁剪交给客户端）。
   *
   * ⚠️ **必须注册在通配 `ANY /api/emby/*rest` 之前**。
   */
  const serveSubtitle = async (req, res, { params, pathname, query }) => {
    /* AccessToken 守卫（见 service.authorize）：无效/缺失一律 401。**只验 token、不比对 UserId**（#12-1） */
    const denied = service.authorize(req);
    if (denied) {
      log.logResult(req, `字幕 Videos/${params.itemId}/Subtitles/${params.index}`, denied);
      return sendResult(res, denied);
    }

    const m = /^Stream\.(srt|subrip|ass|ssa|vtt|webvtt)$/i.exec(params.file);
    if (!m) return notImplemented(req, res, { pathname, query });

    /* 客户端把版本里申报的 `Codec` 名原样拼回 URL：Emby 用 `subrip` 指 SRT、`webvtt` 指 VTT
     * （见 service.SUBTITLE_CODEC），归一到契约认的 `srt` / `vtt` 再交给 service。 */
    const format = { subrip: 'srt', webvtt: 'vtt' }[m[1].toLowerCase()] || m[1].toLowerCase();

    const out = await service.getSubtitle(
      params.itemId,
      params.mediaSourceId,
      params.index,
      format
    );
    log.logResult(req, `字幕 Videos/${params.itemId}/Subtitles/${params.index}`, out);
    if (out.buffer) return sendBuffer(res, out.status, out.buffer, out.contentType);
    return sendJson(res, out.status, out.body);
  };
  r.add('GET', '/api/emby/Videos/:itemId/:mediaSourceId/Subtitles/:index/:file', serveSubtitle);
  /* 带起播位置的变体：多一段 `:start`，同一处理 */
  r.add('GET', '/api/emby/Videos/:itemId/:mediaSourceId/Subtitles/:index/:start/:file', serveSubtitle);

  /**
   * `GET /api/emby/stream?seg=…&sid=…` —— **`proxy` 档 HLS 清单改写出来的子地址**（分片 / 子清单 / 密钥）。
   *
   * 与 agg 那条 `/api/agg/stream?seg=` 是**同一条实现**（`relayBytes` + 签名子地址），只是路径不同：
   * Emby 实例端口的监听**只收 `/api/emby/` 前缀**（见 `listener.js`），清单是客户端在**实例端口**上
   * 取回去的，里面改写出的分片地址也只会打回实例端口 —— 指到 `/api/agg/stream` 必吃 404。
   *
   * **不走面板 cookie 门禁**（`core/auth.js` 的 `needsAuth` 对非面板自用的 `/api/emby/*` 放行），
   * 也不校验 Emby token：这是**面板自己发出去的子地址**，唯一的凭证是那道 HMAC 签名
   * （`core/auth.js` 的 `signStreamPart`）。没有它，这个端点就是个人人可用的开放代理。
   *
   * ⚠️ **必须注册在通配 `ANY /api/emby/*rest` 之前**。
   */
  r.add('GET', '/api/emby/stream', async (req, res, { query }) => {
    const seg = String(query.get('seg') || '').trim();
    if (!seg) return notImplemented(req, res, { pathname: '/api/emby/stream', query });
    return streamKernel.servePart(req, res, { seg, sid: String(query.get('sid') || '').trim() });
  });

  /* HLS 域名端点：清单里的分片改写成 /api/emby/hls/{host}/{path}，进来后单连接去取。
   * 必须在通配之前。实例端口的根路径兜底会把 /hls/… 收成这条。 */
  r.add('GET', '/api/emby/hls/:host/*path', (req, res, { params, query }) => {
    return streamKernel.serveHls(req, res, { host: params.host, path: params.path, query });
  });

  /**
   * 图片中继：`GET /api/emby/img/{host}/{path}?…&mbm=<签名>`（契约里的「面板代取」形态）。
   *
   * 图床**不带 Referer 就取不到**（403）那批封面，由插件把地址写成这个前缀，面板在出图那一跳
   * 补签名、客户端再回来取（见 `stream.js` 的 `serveImage`）。放在这一层的原因与 `/hls` 相同：
   * **实例端口只收 `/api/emby/`**，客户端也**只在这个前缀下发请求** —— 所以面板给客户端的任何
   * "回面板取"的地址都必须落在 `/api/emby/` 下（反例见 ADR-0079）。
   *
   * 同样**豁免 token**（Emby 图片端点本来就不看凭证）；**凭证就是那道签名**：签名覆盖
   * `{host}/{path}/上游query/{mbh}`，`mbh` 是插件申报的 Referer/UA —— 面板不拿站点域名当白名单，
   * 也不猜哪个图床要头（那是插件的知识）。
   *
   * ⚠️ **必须注册在通配 `ANY /api/emby/*rest` 之前**。
   */
  r.add('GET', '/api/emby/img/:host/*path', (req, res) => {
    return streamKernel.serveImage(req, res);
  });

  /**
   * 下载：`GET /api/emby/Items/{ItemId}/Download?MediaSourceId=<版本 Id>&DeviceId=…`。
   *
   * 实测（SenPlayer/6.2.1，三体 S1E2）12 小时里试了 **8 次**，每次都落进通配的 501 → 它就一直重试。
   * 这条端点要的东西**和拉流一模一样**：`MediaSourceId` 里已经编着 站点/线路/vod，所以直接复用
   * `resolveStream` → `serveStream`（同一条链路、同一次上游取地址），不新增任何取数逻辑。
   *
   * ⚠️ **302 之后由源站应答**：`Content-Disposition`（文件名）、`Content-Type`、断点续传全是源站说了算，
   * 面板改不了。要"片名.S01E01.mkv"那种漂亮文件名，只能在面板里代为转发**全量字节**并自己写
   * `Content-Disposition` —— 那与「面板不扛流量」（ADR-0006）直接冲突，本实现不做。
   *
   * 同族的 `Items/{ItemId}/File`（也是下载）**先不做**：客户端日志里从没出现过，
   * 按"等客户端日志暴露再接线"的老规矩办 —— 出现了再加一条同样的路由即可。
   * （真机实测**两台都支持**这条、有效 token 回 206 字节，见 emby-compat「十、#12」的 12-3 ——
   * 登记为**已知未实现**，仍不提前接线。）
   */
  r.add('GET', '/api/emby/Items/:itemId/Download', async (req, res, { params, query }) => {
    /* AccessToken 守卫（见 service.authorize）：无效/缺失一律 401。**只验 token、不比对 UserId**（#12-1） */
    const denied = service.authorize(req);
    if (denied) {
      log.logResult(req, `下载 Items/${params.itemId}/Download`, denied);
      return sendResult(res, denied);
    }
    /* 实例级「下载」开关（默认开）：关掉时拒绝下载（403），与 policy `EnableContentDownloading`、
     * 条目 `CanDownload` 同一口径 —— 握手说"不能下"、端点也真的不给下。 */
    if (!service.allowDownload()) {
      const off = { status: 403, text: 'Downloading is disabled on this server.', log: '下载开关已关闭' };
      log.logResult(req, `下载 Items/${params.itemId}/Download`, off);
      return sendResult(res, off);
    }

    const out = await service.resolveStream(
      params.itemId,
      query.get('MediaSourceId'),
      req // 由本跳的 Host 推 clientHost / origin：本地实例回的是回环地址，插件拿它拼成客户端够得着的
    );
    return serveStream(req, res, out, `Items/${params.itemId}/Download`, '下载');
  });

  /* 相似推荐：按条目的坐标反查上游（与季/集同类，归 emby 层，不走首页模块） */
  /**
   * `GET /Items/{ItemId}/Similar` —— **只验 token、不比对 `UserId`**（17-1 起对齐真机，见「五」与「十」#17）。
   * 真机实测：无 / 无效 token → 401 纯文本；有效 token + 错配 / 不存在 / 不带 `UserId` → 仍 200（取的是上游推荐，属内容数据）。
   */
  r.add('GET', '/api/emby/Items/:itemId/Similar', async (req, res, { params, query }) => {
    const q = log.queryBrief(query);
    const denied = service.authorize(req);
    if (denied) {
      log.logResult(req, `相似推荐 Items/${params.itemId}/Similar`, denied, q);
      return sendResult(res, denied);
    }

    const out = await service.getSimilar(params.itemId, query.get('Limit'));guard.clean(req,out,query);
    service.applyUserData(out, userIdOf(query), req);
    log.logResult(req, `相似推荐 Items/${params.itemId}/Similar`, out, q + " " + log.countOf(out, "Items"));
    return sendJson(res, out.status, out.body);
  });

  /* ---------------- 图片（**豁免 AccessToken**） ---------------- */

  /**
   * `GET /Items/{ItemId}/Images/{type}[?tag=…&maxWidth=…&quality=…]` —— `type` 形如 `Primary` / `Backdrop` / `Logo`。
   *
   * - **豁免 AccessToken**：实测图片请求的凭证携带**不统一**（同一批 8 条里 5 条带 `x-emby-authorization`、
   *   3 条**什么凭证都不带**）。要求 token 会让那部分客户端图全挂。
   * - tag 是 `cpimg.<base64url(图片URL)>.<签名>`（见 `service.imageTag`）——
   *   **验签不过一律 404**：这个端点豁免 token，不签名就等于把面板变成"替任何人取任意 URL"的开放代理。
   * - **一律 302**（面板不再代取字节，取向与拉流 / 下载一致）：只回一个 `Location`，图在源站与
   *   客户端之间直接跑。代价是**客户端得自己连得到图床**（该域申报的图片基地址那台站），面板不再兜这条网络。
   * - **两条取图路**：① tag 验签通过（客户端把 tag 带回来了）→ 从 tag 里解出 URL；
   *   ② 没带 tag / 验签不过 → 查**本地图片索引**（见下）。两条都取不到才 404。
   *   ⚠️ 已否决方案：不要用"按条目 Id 反查上游"作兜底 ——
   *   那随片库规模**线性**消耗上游配额（实测 340 次请求 ≈ 55 次调用），而图片位置**本来就在本地**。
   *   现为零成本的本地索引。
   * - `maxWidth` / `quality` / `type` / `index` 忽略：URL 来自 tag 或索引，302 到**原图**
   *   （插件给的地址本来就是按尺寸取的）。
   * - **`/:index` 变体**：给了多张背景图（`BackdropImageTags[]`）后，客户端会按
   *   `Images/Backdrop/0`、`/1`… 逐张要 —— 路径里那个 index **只在查索引时用**（tag 里逐张带着呢）。
   */
  const imagesByType = async (req, res, { params, query }) => {
    const label = `Items/${params.itemId}/Images/${params.type}${params.index !== undefined ? '/' + params.index : ''}`;
    const rawTag = String(query.get('tag') || '');

    /* tag 验签通过 → 直接用它里面的 URL（零上游调用）。
     * ② 没带 tag / 验签不过 → 查**本地图片索引**（`service.imageUrlFromIndex`）：
     *    索引在发 tag 时顺带记下（见 `service.tagAndRemember`），URL 本来就在本地，
     *    所以这一步**零上游调用**。命中即可正常出图。
     * ③ 索引也没有 → **尝试从上游取一次**（兜底：面板重启后索引清空，客户端还缓存着旧条目 Id）：
     *    仅限电影/剧集的主图（Primary），避免批量背景图打爆上游。
     * ④ 都取不到 → 404。
     * 图片端点豁免 token，所以"URL 必须由本面板签过或记过"是这里唯一的 SSRF 防线。 */
    let url = service.parseImageTag(params.itemId, rawTag);
    let via = 'tag';
    if (!url) {
      url = service.imageUrlFromIndex(params.itemId, params.type, params.index);
      via = '索引';
    }
    if (!url && params.type === 'Primary') {
      /* 兜底：索引缺失时，尝试从上游取一次条目信息并缓存图片。
       * 这发生在面板重启后、客户端还缓存着旧条目 Id 的场景。
       * 只兜底 Primary 主图，避免批量背景图请求打爆上游。 */
      try {
        const out = /^tmdb_\d+_movie$/.test(params.itemId)&&rawTag==="catalog"?await service.catalogPoster(params.itemId):await service.getItem(params.itemId);
        /* getItem 内部会调 tagAndRemember（见 service.js 的 item.ImageTags 组装），索引已写入，重查一次 */
        if (out.status === 200 && out.body && out.body.ImageTags) {
          url = service.imageUrlFromIndex(params.itemId, params.type, params.index);
          via = '兜底';
        }
      } catch {
        /* 兜底失败不阻塞，继续走 404 */
      }
    }
    if (!url) {
      /* 诊断要能一眼看出"是没带 tag，还是带了但对不上"——两者的修法完全不同 */
      const shape = rawTag
        ? rawTag.startsWith('cpimg.')
          ? 'tag 验签不过'
          : `tag 非本面板格式：${rawTag.slice(0, 24)}…`
        : '客户端未回传 tag';
      console.log(`  ✘ emby 图片 ${label} → HTTP 404 ${shape}，索引也没有${log.clientTag(req)}`);
      return sendJson(res, 404, { error: '这张图取不到：tag 验签不过，索引里也没有' });
    }

    /* 出图这一跳**只认两种形态**（判据的唯一出处是 `core/image-url.js`，见 ADR-0079）：
     *   · `relay`（`/api/emby/img/…`，插件声明"这张图请面板代取"）→ 补**本跳 origin** + 一道面板
     *     签名。签名是这条中继唯一的凭证 —— 面板不拿站点域名当白名单（见 stream.js 的 `serveImage`）。
     *   · `absolute`（图床完整地址）→ 原样 302。面板不知道也不猜哪个域名要 Referer，
     *     那是插件的事：要走中继就由插件写成上一种形态来表达。
     * ⚠️ **其余形态一律不出图**（这里如实 404）。相对路径的归属是**图床**（要按该域的 `imageBase`
     *   拼，见 meta-bridge 的 `imageUrlOf`）；把它补成本机 origin 只会产出客户端取不到的地址 ——
     *   本机只有 `/api/emby/` 前缀下的端点，而客户端也**只在这个前缀下发请求**：实测正好是
     *   「302 到 `http://实例:8092/xxx.jpg` → 客户端改写成 `/api/emby/xxx.jpg` → 501 刷屏」
     *   （反例见 ADR-0079）。这类值只可能是旧索引 / 旧 tag 留下的，404 一行点名即可。 */
    const kind = imageKindOf(url);
    if (kind === 'relay') {
      url = streamKernel.originOf(req) + streamKernel.signImagePath(url);
    } else if (kind !== 'absolute') {
      console.log(`  ✘ emby 图片 ${label} → HTTP 404 地址形态不可用（${kind}）：[redacted]${log.clientTag(req)}`);
      return sendJson(res, 404, { error: '这张图取不到：地址形态不可用（只接受完整 URL 或面板代取形态）' });
    }

    /* 一律 302（见上面那段）：面板只回 `Location`，字节全在源站与客户端之间跑。
     * 两条取图路（tag / 本地索引）已经在上面对 URL 做过校验，仍是这里唯一的 SSRF 防线。
     * ⚠️ 日志必须写出**这一发去了哪**：客户端拿 302 自己取图，它取不动时面板这边**什么都看不到**
     * （没有后续请求）。只写 `via=tag` 看不出问题 —— 「中继」还是「直连 <某 host>」才是一眼定位的关键。 */
    const toRelay = kind === 'relay';
    let dest = url;
    try {
      const u = new URL(url);
      dest = `${u.host}${u.pathname}`;
    } catch { /* 认不出就原样记 */ }
    log.logResult(req, `图片 ${label}`, { status: 302, log: `via=${via} → ${toRelay ? '中继' : '直连'} ${dest.slice(0, 90)}` });
    /* `Location` 里的非 ASCII 必须先编码（同 serveStream 那段）：HTTP 头只认 ASCII。
     * 用 `encodeLocation` 而非 `encodeURI`：后者把 `%` 也转义，会破坏源直链已有的签名。 */
    res.writeHead(302, { Location: encodeLocation(url), 'Cache-Control': 'public, max-age=86400' });
    return res.end();
  };
  r.add('GET', '/api/emby/Items/:itemId/Images/:type', imagesByType);
  r.add('GET', '/api/emby/Items/:itemId/Images/:type/:index', imagesByType);

  /**
   * 用户头像 `GET /Users/{UserId}/Images/{type}` —— **豁免 token**（与条目图片同理）。
   *
   * **回部署者提供的品牌图标**：`assets/default-avatar.png`，所有用户共用同一张；
   * UserDto.PrimaryImageTag / SessionInfo.UserPrimaryImageTag 与其内容 md5 同源（见 service）。
   * 文件缺失 → service 回 404，这里照常分发。
   * （原先按 userId 派生纯色 PNG 的实现在 git 61b3d0d 里。）
   */
  r.add('GET', '/api/emby/Users/:userId/Images/:type', (req, res, { params }) => {
    const out = service.userImage(params.userId, params.type);
    log.logResult(req, `用户头像 Users/${params.userId}/Images/${params.type}`, out);
    if (out.buffer) return sendBuffer(res, out.status, out.buffer, out.contentType);
    return sendJson(res, out.status, out.body);
  });

  /* ---------------- 面板自用（非 Emby 客户端协议） ----------------
   * 这一节里的端点**都走面板门禁**（core/auth.js 的 EMBY_PANEL_RE）：Emby 客户端不该、
   * 也调不到它们；实例端口那一侧由 listener.js 的 PANEL_ONLY_RE 用同一份名单挡掉。
   * ⚠️ 必须全部注册在下面那条 ANY 通配之前，否则一律 501。
   */

  /**
   * 把处理器跑在某个实例的上下文里（见 instance.runWith）——
   * 账号、会话、播放进度、握手身份、首页插件全跟着这个实例走。
   *
   * 实例不存在就 404，**绝不回落默认实例**：面板传错 id 时要看得见错误，
   * 而不是悄悄把改动落到别人头上（那是"删错账号"级别的坑）。
   */
  const withInstance = (fn) => (req, res, ctx) => {
    const inst = instance.get(ctx.params.iid);
    if (!inst) return sendJson(res, 404, { error: '实例不存在' });
    return instance.runWith(inst, () => fn(req, res, ctx));
  };

  /** 面板对外的主机名：从请求的 Host 头取、去掉端口 —— 拼"连接地址"给用户复制用。
   * 写死 127.0.0.1 对用户没用：客户端多半在另一台机器上（面板跑在容器里更是如此）。
   * 实现收在 `service.hostOf`（`System/Info` 的 `LocalAddress` 用同一份）。 */
  function reqHost(req) {
    return service.hostOf(req);
  }

  /* ---------------- 面板自用：Emby 实例（多实例） ----------------
   * 清单 = `data/emby/instances.json`（见 instance.js）；运行态 = listener.states()。
   * ⚠️ 下面那几个计数**必须在实例上下文里取**：账号与会话在各自的库里，媒体库条数跟着
   * 该实例选中的首页插件走（见 home.enabledRows）。 */
  function describeInstance(inst, req) {
    const st = listener.states()[inst.id] || {};
    return {
      ...instance.publicInstance(inst),
      running: !!st.running,
      error: st.error || '',
      url: `http://${reqHost(req)}:${inst.port}`,
      accountCount: db.countAccounts(),
      sessionCount: db.countSessions(),
      viewCount: home.enabledRows().length,
    };
  }

  const described = (inst, req) => instance.runWith(inst, () => describeInstance(inst, req));

  r.add('GET', '/api/emby/instances', (req, res) => {
    const list = instance.list().map((x) => described(x, req));
    log.logResult(req, 'Emby 实例列表', { status: 200, log: `${list.length} 个` });
    return sendJson(res, 200, { instances: list, max: instance.MAX_INSTANCES });
  });

  /* 实例编辑弹窗那个下拉用：列**所有** home 插件（含未启用的，见 home.pluginChoices） */
  r.add('GET', '/api/emby/home-plugins', (req, res) => {
    const plugins = home.pluginChoices();
    log.logResult(req, '首页插件清单', { status: 200, log: `${plugins.length} 个` });
    return sendJson(res, 200, { plugins });
  });

  /* 实例编辑弹窗那个多选用：列所有元数据域（含未启用的，见 meta.domains）—— 决定这个实例的搜索走哪些域 */
  r.add('GET', '/api/emby/meta-domains', (req, res) => {
    meta.ensureProviders();
    const domains = meta.domains().map((d) => ({ domain: d.domain, label: d.label, enabled: d.enabled, status: d.status }));
    log.logResult(req, '元数据域清单', { status: 200, log: `${domains.length} 个` });
    return sendJson(res, 200, { domains });
  });

  r.add('POST', '/api/emby/instances', async (req, res) => {
    const body = (await readBody(req)) || {};
    let inst;
    try {
      inst = await instance.add(body); // 端口留空则自己挑一个空闲的（见 instance.findFreePort）
    } catch (e) {
      console.log(`  ✘ emby 新增实例 → HTTP 400 ${(e && e.message) || e}`);
      return sendJson(res, 400, { error: (e && e.message) || '新增实例失败' });
    }
    /* 当场起监听：**失败也不回错** —— 实例已经建好了，端口被占只是运行态（面板上红字提示） */
    const up = await listener.restart(inst.id);
    console.log(`  ✔ emby 新增实例 → HTTP 200 id=${inst.id} 端口=${inst.port}${up.ok ? '' : `（未监听：${up.error}）`}`);
    return sendJson(res, 200, { instance: described(inst, req) });
  });

  r.add('PATCH', '/api/emby/instances/:iid', async (req, res, { params }) => {
    const body = (await readBody(req)) || {};
    let inst;
    try {
      /* 校验都在 instance.validate 里（名字长度 / 端口范围 / 不能占面板端口 / 端口不能与别的实例重复） */
      inst = instance.patch(params.iid, body);
    } catch (e) {
      console.log(`  ✘ emby 改实例 → HTTP 400 ${(e && e.message) || e}`);
      return sendJson(res, 400, { error: (e && e.message) || '修改实例失败' });
    }
    if (!inst) return sendJson(res, 404, { error: '实例不存在' });

    /* 端口 / 启停可能变了 —— 一律重开一次监听（restart 幂等：同端口且已在听就什么都不做） */
    const up = await listener.restart(inst.id);
    console.log(`  ✔ emby 改实例 → HTTP 200 id=${inst.id} 端口=${inst.port} 启用=${inst.enabled}${up.ok ? '' : `（未监听：${up.error}）`}`);
    return sendJson(res, 200, { instance: described(inst, req) });
  });

  r.add('DELETE', '/api/emby/instances/:iid', (req, res, { params }) => {
    /* 先停监听：否则实例文件都删了、端口上还挂着一个"属于不存在实例"的服务 */
    listener.stop(params.iid);
    let inst;
    try {
      inst = instance.remove(params.iid);
    } catch (e) {
      /* 默认实例不给删（见 instance.remove）—— 老数据的落点在它身上 */
      console.log(`  ✘ emby 删实例 → HTTP 400 ${(e && e.message) || e}`);
      return sendJson(res, 400, { error: (e && e.message) || '删除实例失败' });
    }
    if (!inst) return sendJson(res, 404, { error: '实例不存在' });
    console.log(`  ✔ emby 删实例 → HTTP 200 id=${inst.id}（该实例的账号与观看进度一并删掉）`);
    return sendJson(res, 200, { ok: true, remaining: instance.list().length });
  });

  /* ---------------- 面板自用：账号（**按实例**） ----------------
   * 账号表在**该实例自己的库**里（`dbFile`，见 instance.js），密码只有 scrypt 哈希。
   * 入参校验 + 日志都在这里；**响应与日志绝不出现密码或哈希**（对外的形状统一走 db.publicAccount）。 */
  const ACC_NAME_MAX = 64;
  const ACC_PASS_MIN = 6;

  /** 新增账号的入参校验；返回 { error } 或 { username, password } */
  function readNewAccount(body) {
    const username = String((body && body.username) || '').trim();
    const password = String((body && body.password) || '');
    if (!username) return { error: '用户名不能为空' };
    if (username.length > ACC_NAME_MAX) return { error: `用户名最长 ${ACC_NAME_MAX} 个字符` };
    if (password.length < ACC_PASS_MIN) return { error: `密码至少 ${ACC_PASS_MIN} 位` };
    return { username, password };
  }

  const isUniqueErr = (e) => /UNIQUE/i.test(String((e && e.message) || ''));

  const listAccounts = (req, res, ctx) => {
    /* UserId 是**算出来**的（md5(serverId|用户名)，见 service.userId），库里没这一列；
     * 客户端日志里只出现它，页面上带上才排查得动。 */
    const list = db.listAccounts().map((a) => ({ ...db.publicAccount(a), userId: service.userId(a.username) }));
    log.logResult(req, `账号列表 [${ctx.params.iid}]`, { status: 200, log: `${list.length} 个` });
    return sendJson(res, 200, { accounts: list });
  };

  const createAccount = async (req, res, ctx) => {
    const body = await readBody(req);
    const input = readNewAccount(body);
    if (input.error) {
      console.log(`  ✘ emby 新增账号 [${ctx.params.iid}] → HTTP 400 ${input.error}`);
      return sendJson(res, 400, { error: input.error });
    }
    if (db.findAccountByName(input.username)) {
      console.log(`  ✘ emby 新增账号 [${ctx.params.iid}] → HTTP 409 用户名已存在：[redacted]`);
      return sendJson(res, 409, { error: '用户名已存在' });
    }
    try {
      const acc = db.publicAccount(db.addAccount(input.username, input.password));
      console.log(`  ✔ emby 新增账号 [${ctx.params.iid}] → HTTP 200 id=${acc.id} user=[redacted]`);
      return sendJson(res, 200, { account: acc });
    } catch (e) {
      /* 并发插入时唯一约束兜底（上面的查重只是给友好提示） */
      if (isUniqueErr(e)) return sendJson(res, 409, { error: '用户名已存在' });
      throw e;
    }
  };

  /* 改：username / password 各自可选（只传 password 就是改密）；两个都不传 = 没内容可改 */
  const updateAccount = async (req, res, { params }) => {
    const exists = db.getAccount(params.id);
    if (!exists) {
      console.log(`  ✘ emby 改账号 [${params.iid}] → HTTP 404 id=${params.id}`);
      return sendJson(res, 404, { error: '账号不存在' });
    }
    const body = (await readBody(req)) || {};
    const patch = {};

    if (body.username !== undefined) {
      const username = String(body.username).trim();
      if (!username) return sendJson(res, 400, { error: '用户名不能为空' });
      if (username.length > ACC_NAME_MAX) return sendJson(res, 400, { error: `用户名最长 ${ACC_NAME_MAX} 个字符` });
      const other = db.findAccountByName(username);
      if (other && Number(other.id) !== Number(exists.id)) {
        console.log(`  ✘ emby 改账号 [${params.iid}] → HTTP 409 用户名已存在：[redacted]`);
        return sendJson(res, 409, { error: '用户名已存在' });
      }
      patch.username = username;
    }
    if (body.password) {
      const password = String(body.password);
      if (password.length < ACC_PASS_MIN) return sendJson(res, 400, { error: `密码至少 ${ACC_PASS_MIN} 位` });
      patch.password = password;
    }
    if (!patch.username && !patch.password) return sendJson(res, 400, { error: '没有要修改的内容' });

    try {
      const acc = db.publicAccount(db.updateAccount(params.id, patch));
      const changed = [patch.username && patch.username !== exists.username ? '用户名' : '', patch.password ? '密码' : ''].filter(Boolean).join('+');
      console.log(`  ✔ emby 改账号 [${params.iid}] → HTTP 200 id=${acc.id} user=[redacted] 改了：${changed}`);
      return sendJson(res, 200, { account: acc });
    } catch (e) {
      if (isUniqueErr(e)) return sendJson(res, 409, { error: '用户名已存在' });
      throw e;
    }
  };

  const removeAccount = (req, res, { params }) => {
    const acc = db.getAccount(params.id);
    if (!acc || !db.removeAccount(params.id)) {
      console.log(`  ✘ emby 删账号 [${params.iid}] → HTTP 404 id=${params.id}`);
      return sendJson(res, 404, { error: '账号不存在' });
    }
    /* 删最后一个也允许：删光后退化成「还没有账号 → 登录 401」，面板随时能重建 */
    console.log(`  ✔ emby 删账号 [${params.iid}] → HTTP 200 user=[redacted] 剩余 ${db.countAccounts()} 个`);
    return sendJson(res, 200, { ok: true, remaining: db.countAccounts() });
  };

  /* 四条**都带实例维度**：面板「Emby → 账号」页顶部先选实例，下面这张表只作用于它。
   * 注册在这里 = 在下面那条 ANY 通配之前；路径里的 `:iid` 由 withInstance 翻成实例上下文，
   * 所以处理器里 db.* 取到的就是**那个实例自己的库**（见 instance.js 的 dbOf）。 */
  r.add('GET', '/api/emby/instances/:iid/accounts', withInstance(listAccounts));
  r.add('POST', '/api/emby/instances/:iid/accounts', withInstance(createAccount));
  r.add('PUT', '/api/emby/instances/:iid/accounts/:id', withInstance(updateAccount));
  r.add('DELETE', '/api/emby/instances/:iid/accounts/:id', withInstance(removeAccount));

  /* 缓存用量 / 清空**不在这一层**了：缓存跨两个库（`data/cache/detail.db` +
   * `data/emby/cache.db`），"清空"必须只有一个入口 —— 见面板层 `GET|DELETE /api/panel/cache`。 */

  /* ⚠️ 首页插件那 8 个面板自用端点（`/api/emby/home/**`）**已删** ——
   * 首页插件改造成统一插件（走插件机制装的那种）之后，装 / 卸 / 启停 / 设置全在
   * 「插件 → 管理」页上（插件自己的设置页是它自带的 webui），见
   * docs/plugin-migration-plan.md 批次 9。 */

  /* ---------------- 播放进度上报（客户端 → 落库） ----------------
   * 实测（SenPlayer 6.2.1，见 docs/playback-progress.md §11）：
   *   · 开始 1 次 `POST /Sessions/Playing`；心跳每 **10 秒** 1 次 `POST /Sessions/Playing/Progress`；结束 1 次 `…/Stopped`；
   *   · body 里 `ItemId` 就是**本面板发出去的 Id**（`{域}_{编号}_tv_s{n}_e{m}` / `{域}_{编号}_movie`），
   *     另有 `PositionTicks` / `RunTimeTicks`（**只有部分心跳带**）/ `MediaSourceId` / `PlaySessionId`；
   *   · **没有 `Played` 字段，也不带 `UserId`** ⇒ "看完"只能按比例判，账号从 token 认。
   * 三条一律回 **204 空体**（真机实测同此：它连 `Progress` 的 token 都不校验；本层按 ADR-0009 三条都校验）。
   * ⚠️ 必须注册在下面的通配之前，否则又是 501。
   */
  const playbackReport = (kind, label) =>
    r.add('POST', `/api/emby/Sessions/${label}`, async (req, res, { query }) => {
      let body = {};
      try {
        body = await readBody(req);
      } catch {
        /* body 不是合法 JSON（或读失败）→ 当空上报处理，`recordPlayback` 会如实说"Id 认不出" */
        body = {};
      }
      const out = service.recordPlayback(req, kind, body);
      if(out.status===204&&guard.enabled(req)){
       if(kind==='start'){
        if(process.env.MB_FOLLOW==='1'&&body.ItemId?.includes('_tv_s'))try{require('./series-index').prioritizeEpisode(body.ItemId)}catch(e){console.warn('queue siblings',e.code||e.name)}
        const key=streamKey(req,body.ItemId),t=timings.get(key)
        indexed.report(t,body.ItemId)
        timings.delete(key)
        if(t&&Date.now()-t.t0<120000)console.log("V10 start",body.ItemId,t.mode,t.ms,Date.now()-t.t0)
        health.prioritize(6500);demand={id:body.ItemId,until:Date.now()+12000}}
       if(kind==='stop'&&demand?.id===body.ItemId)demand=null
      }
      log.logResult(req, `播放上报 Sessions/${label}`, out, log.queryBrief(query));
      return sendOut(res, out);
    });
  playbackReport('start', 'Playing');
  playbackReport('progress', 'Playing/Progress');
  playbackReport('stop', 'Playing/Stopped');

  /* **旧版族**（Emby 早期 API）：`Users/{UserId}/PlayingItems/{ItemId}[/Progress]`。
   * 实测 HamHub Android/1.0.0 走的是这一族（不是上面的 `Sessions/Playing*`）：
   *   · `POST   …/PlayingItems/{ItemId}`            ← 开始；
   *   · `POST   …/PlayingItems/{ItemId}/Progress`   ← 心跳；
   *   · `DELETE …/PlayingItems/{ItemId}`            ← 结束。
   * 与新版**最大的不同**：`ItemId` 在**路径**、参数在 **query**、**没有 JSON body**。
   * 这里把 path/query 拼成 `recordPlayback` 认的形状，落库口径与上面三条完全一致（含 204 空体）。
   * ⚠️ 旧版族**不带 `RunTimeTicks`** ⇒ 时长未知时只能按位置记，"看完"可能判不出
   *    （`recordPlayback` 会照实记「时长未知」）。
   * ⚠️ 必须注册在下面的通配之前，否则又是 501。 */
  const playingReport = (kind, label) => (req, res, { params, query }) => {
    const out = service.recordPlayback(req, kind, {
      UserId: params.userId,
      ItemId: params.itemId,
      PositionTicks: query.get('PositionTicks'),
      RunTimeTicks: query.get('RunTimeTicks'),
    });
    log.logResult(req, `播放上报 PlayingItems/${label}`, out, log.queryBrief(query));
    return sendOut(res, out);
  };
  r.add('POST', '/api/emby/Users/:userId/PlayingItems/:itemId/Progress', playingReport('progress', 'Progress'));
  r.add('POST', '/api/emby/Users/:userId/PlayingItems/:itemId', playingReport('start', '开始'));
  r.add('DELETE', '/api/emby/Users/:userId/PlayingItems/:itemId', playingReport('stop', '结束'));

  /* ---------------- 观看状态的**写**端点（客户端改「继续观看」「已看」「收藏」） ----------------
   * 四条都是实测在打的：
   *   · `POST Users/{UserId}/Items/{ItemId}/HideFromResume?Hide=true|false` —— Rex/0.1.0，「从继续观看里移除」；
   *   · `POST Users/{UserId}/PlayedItems/{ItemId}` —— SenPlayer/6.2.1，「标记已看」；
   *   · `DELETE Users/{UserId}/PlayedItems/{ItemId}` —— 同上，「标记未看」；
   *   · `POST|DELETE Users/{UserId}/FavoriteItems/{ItemId}` —— Rex/1.0.0，「收藏 / 取消收藏」。
   * 一律**校验 token**（动的是某个账号的观看/收藏记录，见 ADR-0009），回 **200 + 该条目的 `UserData`**；
   * Id 认不出 → **204 且不写库**（与三条上报同口径 —— 客户端只是想让状态变一下，回错会弹错误框）。
   * ⚠️ 必须注册在下面的通配之前，否则又是 501。
   */
  r.add('POST', '/api/emby/Users/:userId/Items/:itemId/HideFromResume', (req, res, { params, query }) => {
    /* `Hide` 缺省当 true —— 端点名字就是 Hide，客户端只在要恢复时才带 `false` */
    const hide = String(query.get('Hide') || '').toLowerCase() !== 'false';
    const out = service.setHiddenFromResume(req, params.userId, params.itemId, hide);
    log.logResult(req, `继续观看开关 Users/…/Items/${params.itemId}/HideFromResume`, out, log.queryBrief(query));
    return sendOut(res, out);
  });

  /* 标记已看 / 未看：同一个处理器，只差 `played`（真机是 POST = 已看、DELETE = 未看） */
  const playedItems = (played) => (req, res, { params, query }) => {
    const out = service.setPlayed(req, params.userId, params.itemId, played);
    log.logResult(req, `标记${played ? '已看' : '未看'} Users/…/PlayedItems/${params.itemId}`, out, log.queryBrief(query));
    return sendOut(res, out);
  };
  r.add('POST', '/api/emby/Users/:userId/PlayedItems/:itemId', playedItems(true));
  r.add('DELETE', '/api/emby/Users/:userId/PlayedItems/:itemId', playedItems(false));

  /* 收藏 / 取消收藏：同一个处理器，只差 `favorite`（真机是 POST = 收藏、DELETE = 取消）。
   * `service.setFavorite` 是 async（收藏要按坐标反查元数据做快照），这里必须 await。 */
  const favoriteItems = (favorite) => async (req, res, { params, query }) => {
    const out = await service.setFavorite(req, params.userId, params.itemId, favorite);
    log.logResult(req, `${favorite ? '收藏' : '取消收藏'} Users/…/FavoriteItems/${params.itemId}`, out, log.queryBrief(query));
    return sendOut(res, out);
  };
  r.add('POST', '/api/emby/Users/:userId/FavoriteItems/:itemId', favoriteItems(true));
  r.add('DELETE', '/api/emby/Users/:userId/FavoriteItems/:itemId', favoriteItems(false));

  // The bridge has no independent people catalog or local trailer files.
  r.add('GET','/api/emby/Users/:userId/Items/:itemId/SpecialFeatures',(req,res)=>{
    const denied=service.authorize(req);if(denied)return sendResult(res,denied);return sendJson(res,200,[])
  });
  r.add('GET','/api/emby/Persons',(req,res)=>{
    const denied=service.authorize(req);if(denied)return sendResult(res,denied);
    return sendJson(res,200,{Items:[],TotalRecordCount:0,StartIndex:0})
  });
  r.add('GET','/api/emby/Users/:userId/Items/:itemId/LocalTrailers',(req,res,{params})=>{
    const denied=service.authorize(req);if(denied)return sendResult(res,denied);
    if(/^tmdb_\d+_movie$/.test(params.itemId)&&[18086,18088].includes(req.socket.localPort)){
     const movie={Id:params.itemId,Type:'Movie'};service.applyUserData({body:movie},params.userId,req);
     warmEpisode(req,[movie]);
    }
    return sendJson(res,200,[])
  });
  /* Infuse library bootstrap compatibility: virtual folders mirror this account's home views. */
  r.add('GET', '/api/emby/Library/VirtualFolders', (req, res, { query }) => {
    const denied = service.authorize(req);
    if (denied) return sendResult(res, denied);
    const out = service.getViews();
    const folders = (out.body.Items || []).map((x) => ({ Name: x.Name, ItemId: x.Id, CollectionType: x.CollectionType||'mixed', Locations: [], Guid: x.Id }));
    return sendJson(res, 200, folders);
  });

  /* Infuse probes installed server plugins; this bridge exposes no Emby server plugins. */
  r.add('GET', '/api/emby/Plugins', (req, res) => {
    const denied = service.authorize(req);
    if (denied) return sendResult(res, denied);
    return sendJson(res, 200, []);
  });

  /* Additional read-only Emby endpoints requested by Infuse during startup. */
  r.add('GET', '/api/emby/DisplayPreferences/:displayPreferencesId', (req, res, { params }) => {
    const denied = service.authorize(req);
    if (denied) return sendResult(res, denied);
    return sendJson(res, 200, { Id: params.displayPreferencesId, CustomPrefs: {} });
  });
  r.add('GET', '/api/emby/Packages', (req, res) => {
    const denied = service.authorize(req);
    if (denied) return sendResult(res, denied);
    return sendJson(res, 200, []);
  });

  /* ---------------- 通配：其余一切 /api/emby/** ---------------- */

  r.add('ANY', '/api/emby/*rest', async (req, res, { pathname, query }) => {
    let body = null;
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      try {
        body = await readRawBody(req, 1024 * 1024);
      } catch {
        body = '(请求体读取失败)';
      }
    }
    return notImplemented(req, res, { pathname, query, body });
  });
};
