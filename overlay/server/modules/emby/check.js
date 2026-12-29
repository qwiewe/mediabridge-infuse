// Adapted for Infuse, 2026-12-29. SPDX-License-Identifier: AGPL-3.0-only
const fs=require("fs"),dir=require('./local-data')('vod-audit/'),db=new(require("node:sqlite").DatabaseSync)(dir+"results.sqlite");
db.exec(`pragma journal_mode=WAL;create table if not exists pages(v text primary key,name text,pos integer default 0,total integer,state text default 'run',tries integer default 0);
create table if not exists jobs(id text primary key,title text,type text,cat text,result text,tries integer default 0);
create index if not exists pending on jobs(result) where result is null;
create table if not exists membership(v text,id text,primary key(v,id));
create table if not exists batches(v text,h text,primary key(v,h));`);
const run=(q,...a)=>db.prepare(q).run(...a),sleep=n=>new Promise(r=>setTimeout(r,n));
const agg=require("../agg/api"),ctx=new(require("async_hooks").AsyncLocalStorage)(),orig=agg.detail;
agg.detail=async function(o,...args){const r=await orig.call(this,o,...args),rec=ctx.getStore();
if(rec)(rec.search??=[]).push({domain:o.domain,query:o.name,stats:r.stats?.match,usable:r.stats?.usable,sites:(r.sites||[]).map(y=>[y.key,y.ok,!!y.error,y.detail?.name,y.detail?.year,y.detail?.lines?.length,y.detail?.lines?.filter(l=>l.target).length])});return r};
const log=console.log;console.log=console.warn=console.error=()=>{};
const e=require("./index"),i=require("./instance"),s=require("./service"),p=require("../plugin"),host=require("../plugin/host");
let step="init",time=Date.now();function show(...a){log(step,...a,Date.now()-time,"ms");time=Date.now()}
(async()=>{
await p.autostart();await e.warmHome();await e.ensureMetaProviders();
await i.runWith(i.list().find(x=>x.port===18086),async()=>{
const vs=s.getViews().body.Items.filter(x=>x.Id!==require("./home").viewId("tmdb","movies_index")),seen=new Set(),req={audit:true,headers:{host:"127.0.0.1:18086","user-agent":"Infuse-Direct"},url:"/videos/stream"};
const write=x=>{
 if(x.status==='资源繁忙待复检'){
  const ep=x.id.includes('_tv_s')
  ;(ep?sc.db():md).prepare('update '+(ep?'episodes':'checks')+' set lease=0,due=? where id=?').run(Date.now()+180000,x.id)
  return
 }
 if(x.id.includes('_tv_s')){
 sc.record(x.id,x.status,x.duration)
 if(x.status==='时长不符待复核')sc.run("update episodes set ok=0,due=min(due,?) where id=? and reason='时长不符待复核'",Date.now()+3600000,x.id)
 if(['查询暂时失败','上游连接失败','分片读取失败'].includes(x.status))sc.run("update episodes set due=min(due,?) where id=? and reason is not '分集方式变更'",Date.now()+1800000,x.id)
 const sid=x.id.split('_tv_s')[0]+'_tv'
 run("update jobs set result=? where id=? and (result is null or (json_extract(result,'$.status')!='三段通过' and ?='三段通过'))",JSON.stringify({...x,id:sid,episodeId:x.id}),sid,x.status)
 return
 }run("update jobs set result=? where id=?",JSON.stringify(x),x.id);if(/^tmdb_\d+_movie$/.test(x.id)){
  mi.record(x)
  if(x.status==='时长不符待复核')md.prepare("update checks set ok=0,best=null,due=min(due,?) where id=? and reason='时长不符待复核'").run(Date.now()+3600000,x.id)
  if(['查询暂时失败','上游连接失败','分片读取失败'].includes(x.status))md.prepare("update checks set due=min(due,?) where id=?").run(Date.now()+1800000,x.id)
 }},pool=async(a,c,fn)=>{let k=0;await Promise.all(Array.from({length:c},async()=>{while(k<a.length)await fn(a[k++])}))};
async function probe(x,v,skip=[]){let ms;
const rec={view:v.Name,title:x.Name,id:x.Id},start=Date.now();
ctx.enterWith(rec);try{let id=x.Id;
if(x.Type==="Series"){let se=(await s.getSeasons(id)).body.Items?.find(y=>y.IndexNumber>0);if(!se){rec.status="无季";return}
let eps=(await s.getEpisodes(id,se.Id)).body.Items||[];rec.episodes=eps.length;
if(x.Id.startsWith("hongguo_")&&eps.length){
rec.mode=eps[0].publicOnly?"公开集":eps[0].bundleOnly?"全集":eps.some(y=>y.IndexNumberEnd)?"分段":eps[0].indexedSources?"分集":"待确认";
rec.last=eps.at(-1).IndexNumberEnd||eps.at(-1).IndexNumber;
if(eps.length>1&&rec.mode!=="公开集"&&rec.mode!=="全集"){
rec.coverage=[];
for(const y of new Set([eps[Math.floor(eps.length/2)],eps.at(-1)])){
try{let r=await s.resolveStream(y.Id,y.Id,req);rec.coverage.push([y.Name,r.status,!!r.playlist]);}catch{rec.coverage.push([y.Name,0,false])}
}
}
}let ep=eps.find(y=>y.bundleOnly)||eps[0];if(!ep){rec.status="无分集";return}id=ep.Id;rec.episode=ep.Name}
let a=await s.getItem(id);ms=a.body?.MediaSources||[];rec.sources=ms.length;rec.lookupMs=Date.now()-start;if(!ms.length)rec.reason=a.log?.split("http")[0].slice(0,200);
if(a.body?.RunTimeTicks>0&&id.startsWith('tmdb_'))rec.expectedSeconds=Math.round(a.body.RunTimeTicks/1e7)
if(!ms.length&&a.status===503&&id.startsWith('hongguo_')&&x.Type==='Episode'){
   sc.run("update shows set priority=max(priority,92),due=min(due,?) where id=? and lease<=? and reason is not '分集变化待复核'",Date.now()+60000,id.split('_s')[0],Date.now())
 }
 if(!ms.length){
  rec.status=a.status>=500||rec.search?.some(x=>x.sites?.length&&x.sites.every(y=>y[2]))?'查询暂时失败':'无线路'
  return
 }
const failures=[];let r=await s.resolveStream(id,id,{...req,auditItem:a,skip,failures});if(failures.length)rec.failures=failures;rec.best=r.best;rec.http=r.status;rec.playlistMs=Date.now()-start;
if(r.relay?.url?.startsWith("https://hongguoduanju.com/video/public/")){
 rec.mode="公开集";rec.status="公开集分段异常";rec.scope="官网公开集";const size=ms[0].Size;
 for(const from of [0,Math.floor(size/2),size-512]){
 const res=await fetch(r.relay.url,{headers:{Range:"bytes="+from+"-"+(from+511)},redirect:"error",signal:AbortSignal.timeout(8000)});
 if(res.status!==206||res.headers.get("content-range")!=="bytes "+from+"-"+(from+511)+"/"+size){await res.body?.cancel();return}
 const b=Buffer.from(await res.arrayBuffer());if(b.length!==512||(!from&&b.toString("ascii",4,8)!=="ftyp"))return}
 rec.status="公开集三处读取通过";return}
if(!r.playlist&&failures.includes('capacity')){rec.status='资源繁忙待复检';return}
if(!r.playlist&&failures.length&&failures.every(x=>x==='http404'||x==='http403')){rec.status=failures.every(x=>x==='http404')?'上游地址失效':'上游拒绝或失效';return}
if(!r.playlist&&failures.length){
 if(failures.includes('runtime')){rec.status='时长不符待复核';return}
 if(failures.includes('audio')){rec.status='音轨不可读';return}
 if(failures.includes('segment')){rec.status='分片读取失败';return}
 if(failures.includes('lookup')){rec.status='查询暂时失败';return}
 if(failures.includes('unreadable')){rec.status='清单或直链不可读';return}
 if(failures.includes('network')||failures.includes('timeout')){rec.status='上游连接失败';return}
 if(failures.includes('format')||failures.includes('not-playlist')){rec.status='格式不支持';return}
}
if(!r.playlist){rec.status=r.status===200?"直链待复核":r.status===400?"编号无效":"无可用流";return}
const t=r.playlist.text,parts=t.split(/\r?\n/).filter(x=>x.trim()&&!x.startsWith("#")),ds=Array.from(t.matchAll(/#EXTINF:([\d.]+)/g),m=>+m[1]);rec.duration=Math.round(ds.reduce((a,b)=>a+b,0));rec.cuts=(t.match(/#EXT-X-DISCONTINUITY\b/g)||[]).length;
const stamps=[];for(let j of new Set([0,Math.floor(parts.length/2),parts.length-1])){
rec.status="分段失败";rec.index=j;const u=new URL(parts[j]);if(!u.pathname.startsWith("/api/emby/hls/"))return;
let b=await (r.playlist.pinned?.get(j)||require("./segment-cache")(18086,u,r.playlist.rows?.[j]));
if(r.playlist.align)b=r.playlist.align(j,b)
const z=require("child_process").spawnSync("ffprobe",["-v","error","-threads","1","-select_streams","v:0","-show_entries","stream=codec_name,start_time,width,height","-of","json","pipe:0"],{input:b,timeout:6000});
if(z.error?.code==='EAGAIN'){rec.status='资源繁忙待复检';return}
if(r.playlist.alternateAudio){
 const check=require("child_process").spawnSync("ffmpeg",["-nostdin","-v","error","-xerror","-threads","1","-i","pipe:0","-map","0:v:0","-map","0:a:0","-t","0.5","-threads","1","-f","null","-"],{input:b,timeout:8000,maxBuffer:65536})
 if(check.error?.code==='EAGAIN'){rec.status='资源繁忙待复检';return}
 if(check.status!==0){rec.status='音轨不可读';return}
 rec.audio='verified alternate'
 }
const video=JSON.parse(z.stdout).streams?.[0];if(!video?.codec_name){rec.status="无视频";return}stamps.push(Number(video.start_time));rec.codec=video.codec_name;rec.resolution=[video.width,video.height]}
rec.pts=stamps;
rec.status=stamps.some(x=>!Number.isFinite(x))?"时轴未知":Math.abs(stamps.at(-1)-stamps[0]+ds.at(-1)-rec.duration)>Math.max(10,rec.duration*.03)?"时间轴异常":"三段通过"
}catch(e){rec.error=e.code||e.name;rec.status=rec.status||e.name}finally{if(rec.coverage?.some(z=>!z[2])&&rec.status==="三段通过")rec.status="中段或末段线路异常";rec.ms=Date.now()-start;
 if(rec.status!=='资源繁忙待复检'&&(x.Type==='Movie'||x.Type==='Episode')&&rec.best&&ms?.length){
 if(rec.status!=='三段通过')health.sample(x.Id,rec.best,0,rec.status||'audit')
 if(rec.status==='三段通过'){health.remember(x.Id,ms,rec.best);if(x.Type==='Movie')try{mi.remember(x.Id,ms,rec.best)}catch{}}
 else if(!skip.length&&ms.length>1&&rec.ms<60000){
 const bad=ms.find(m=>mi.key(m.Id)===rec.best);if(bad)return probe(x,v,[bad.Id])
 }}
 write(rec)}}

const add=(id,title,type,cat)=>run("insert or ignore into jobs(id,title,type,cat) values(?,?,?,?)",id,title,type,cat);
for(const v of vs)run("insert or ignore into pages(v,name) values(?,?)",v.Id,v.Name);
let finished=false;
const health=require('./route-health')
function loadHigh(){
 try{return Number(fs.readFileSync('/sys/fs/cgroup/pids.current'))>143||Number(fs.readFileSync('/sys/fs/cgroup/memory.current'))>1540000000}catch{return false}
}
async function guard(){while(health.playing()||loadHigh())await sleep(1400)
 while(fs.existsSync(dir+"pause")||fs.statfsSync(dir).bavail*fs.statfsSync(dir).bsize<5e9)await sleep(30000)}
async function catalog(){
while(true){
const rows=db.prepare("select * from pages where state='run'").all();if(!rows.length)break;
for(const q of rows){
await guard();let why="请求异常";
try{
const l=await s.getItems({headers:{}},null,new URLSearchParams({ParentId:q.v,StartIndex:String(q.pos),Limit:"20",Recursive:"true"})),a=l.body.Items||[],total=q.total??l.body.TotalRecordCount;
if(!a.length){why=q.pos?"提前空页":"空栏目";throw Error()}
const hash=require("crypto").createHash("sha256").update(JSON.stringify(a.map(x=>x.Id).sort())).digest("hex");
db.exec("begin");
if(!run("insert or ignore into batches values(?,?)",q.v,hash).changes){why="重复页";throw Error()}
for(const x of a){add(x.Id,x.Name,x.Type,q.name);run("insert or ignore into membership values(?,?)",q.v,x.Id)}
run("update pages set pos=?,total=?,tries=0,state=? where v=?",q.pos+a.length,total??null,q.pos+a.length>=total||q.name==="随机推荐"?"done":"run",q.v);db.exec("commit")
}catch(err){if(db.isTransaction)db.exec("rollback");run("update pages set tries=tries+1,state=? where v=?",q.tries>=2?why:"run",q.v)}
await sleep(1150)
}}finished=true}
const mi=require('./movie-index'),md=mi.open();
let round=0;
async function discover(){
 const home=require('./home');
 while(true){
 await guard();
 for(const row of ['now_playing','popular','trending']){
 try{let a=await home.listByQuery(new URLSearchParams({ParentId:home.viewId('tmdb',row),StartIndex:'0',Limit:'60'}));
 mi.add(a.items||[]);
 for(const m of a.items||[])md.prepare('update checks set priority=max(priority,2) where id=? and checked=0').run(m.id)
 }catch(e){log('discover',row,e.name)}
 await sleep(6000)
 }
 await sleep(6*3600000)
 }}
// Revisit older verified items gradually. Never bypass leases or the audit pause.
async function refreshRoutes(){
 const index=require('./series-index')
 for(;;){
  await sleep(75000)
  await guard()
  try{
   for(const [d,table] of [[md,'checks'],[index.db(),'episodes']]){
    const now=Date.now(),q=d.prepare('select count(*) n from '+table+' where priority>=10 and due<=?').get(now)
    if(q.n>7)continue
    const expired=health.open().prepare('select id from routes where ts>?').all(now-10*3600000)
    const recent=new Set(expired.map(r=>r.id))
    const row=d.prepare("select id from "+table+" where ok=1 and reason='三段通过' and checked<? and due>? and lease<=? order by checked limit 100").all(now-2*3600000,now,now).find(x=>!recent.has(x.id))
    if(row)d.prepare("update "+table+" set due=0,priority=max(priority,11) where id=? and lease<=?").run(row.id,now)
   }
  }catch(err){log('refresh routes',err.name)}
 }
}
async function work(fast=false){
 while(true){await guard();
 const now=Date.now();
 const pick=cond=>md.prepare("select c.id,m.title from checks c join movies m using(id) where "+cond+" and c.due<=? and c.lease<=? order by priority desc,due,c.rowid limit 1").get(now,now);
 const preferred=fast?pick('priority>=10'): (++round%4===1?pick('checked>0 and priority<10'):round%4===3?pick('checked=0 and priority<10'):null);
 let x=preferred;
 if(!fast&&!x)x=pick("priority<10 and checked=0")||db.prepare("select * from jobs where type='Movie' and result is null order by rowid limit 1").get()||pick("priority<10");
 if(!x){await sleep(fast?850:4000);continue}
 if(!x.type){x.type="Movie";x.cat=fast?"搜索优先":"电影巡检";add(x.id,x.title,x.type,x.cat)}
 if(x.type==='Movie'){
 if(!md.prepare('select 1 from movies where id=?').get(x.id))mi.add([{id:x.id,title:x.title,type:'movie',providerIds:{Tmdb:x.id.split('_')[1]}}]);
 if(!md.prepare("update checks set lease=? where id=? and lease<=?").run(now+180000,x.id,now).changes){await sleep(1500);continue}
 }else if(x.tries>=2){write({id:x.id,status:"进程中断待复查"});continue}
 run("update jobs set tries=tries+1 where id=?",x.id);
 const timer=setTimeout(()=>{log(new Date().toISOString(),"timeout",x.id);write({id:x.id,status:"检测超时"});process.exit(42)},150000);
 await ctx.run(null,()=>probe({Id:x.id,Name:x.title,Type:x.type},{Name:x.cat}));clearTimeout(timer);await sleep(fast?900:2400)
 }}
const sc=require('./series-index')
async function showLoop(){
 let k=0,last=0
 for(;;){
 await guard()
 const now=Date.now()
 if(now-last>600000){
 let pos=sc.one("select * from scan where name='queue'")?.pos||0
 const batch=db.prepare("select rowid,id,title,cat from jobs where type='Series' and rowid>? order by rowid limit 1500").all(pos)
 sc.db().exec('begin immediate')
 try{
 for(const t of batch)sc.queue(t.id,t.title,t.cat)
 if(batch.length)sc.run("insert or replace into scan values('queue',?)",batch.at(-1).rowid)
 sc.db().exec('commit')
 }catch(err){sc.db().exec('rollback');throw err}
 last=now
 }
 const sel=cond=>sc.one("select * from shows where due<=? and lease<=? and "+cond+" order by priority desc,due,rowid limit 1",now,now)
 let x=sel('priority>=80')
 if(!x){k++;x=sel(k%6===0?'checked>0':k%3===1?"kind='variety'":k%3===2?"kind='drama'":"kind='hongguo'")||sel('1')}
 if(!x){await sleep(4000);continue}
 sc.run("update shows set lease=? where id=?",now+180000,x.id)
 const timer=setTimeout(()=>{sc.retryShow(x.id,'加载超时');process.exit(42)},160000)
 await sc.expand(x)
 clearTimeout(timer)
 await sleep(3000)
 }}
async function episodeLoop(){
 let n=0
 while(true){
 await guard()
 const now=Date.now()
 const pick=cond=>sc.one("select e.id,e.sid,e.title,s.kind,s.title name from episodes e join shows s on s.id=e.sid where e.due<=? and e.lease<=? and e.reason is not '分集方式变更' and "+cond+" order by e.priority desc,e.due,e.rowid limit 1",now,now)
 n++
 const cat="s.kind='"+['drama','variety','hongguo'][n%3]+"'"
 const middle="e.priority=1 and e.checked=0 and e.en>1 and e.en<>99999"
 const follow=()=>{
 if(process.env.MB_FOLLOW!=='1')return
 const watched=i.dbOf().prepare("select series_id,season,episode from playback where account_id=1 and hidden=0 and series_id is not null group by series_id order by max(updated_at) desc limit 16").all()
 for(const {series_id,season,episode} of watched){
 const next=sc.one("select e.id,e.sid,e.title,s.kind,s.title name from episodes e join shows s on s.id=e.sid where e.sid=? and e.due<=? and e.lease<=? and e.checked=0 and e.reason is not '分集方式变更' order by case when e.sn=? and e.en>? then 0 when e.sn=? then 1 else 2 end,e.sn,e.en limit 1",series_id,now,now,season,episode,season)
 if(next)return next
 }
 }
 let x
 if(n%4===0)x=pick("e.priority>=80")||pick("e.priority>=58")
 else if(n%4===2)x=pick("e.priority>=58 and "+cat)||pick("e.priority>=58")
 else if(n%5===0)x=pick("e.checked>0 and e.priority<58")||pick("e.checked>0")
 else if(n%4===1)x=pick(cat+" and "+middle)||pick(middle)
 else if(n%4===3)x=follow()
 x=x||pick('e.priority>=75')||pick(n%2===0?cat+' and e.en>1 and e.en<>99999':cat)||pick(cat)||pick('1')
 if(!x){await sleep(2000);continue}
 sc.run("update episodes set lease=? where id=?",now+180000,x.id)
 const timer=setTimeout(()=>{sc.record(x.id,'检测超时');process.exit(42)},145000)
 await ctx.run(null,()=>probe({Id:x.id,Name:x.name+' '+x.title,Type:'Episode'},{Name:sc.kinds[x.kind]}))
 clearTimeout(timer);await sleep(2600)
 }}
async function seriesDiscovery(){
 const home=require('./home')
 for(;;){
 for(const [plugin,row,cat] of [['tmdb','regional_variety','综艺'],['tmdb','regional_series','电视剧'],['hongguo','short-new','短剧'],['hongguo','comic-new','漫剧'],['hongguo','short-hot','短剧']]){
 await guard()
 try{
 const r=await home.listByQuery(new URLSearchParams({ParentId:home.viewId(plugin,row),StartIndex:'0',Limit:'24'}))
 for(const item of r.items||[])sc.queue(item.id,item.title,cat,4)
 }catch{}
 await sleep(10000)
 }
 await sleep(6*3600000)
 }}
sc.db().exec("create table if not exists scan(name text primary key,pos integer)")
await Promise.all([refreshRoutes(),catalog(),work(),work(true),discover(),showLoop(),episodeLoop(),seriesDiscovery()]);

})})().then(()=>process.exit(0)).catch(e=>{log(e.name,e.code);process.exit(1)})
