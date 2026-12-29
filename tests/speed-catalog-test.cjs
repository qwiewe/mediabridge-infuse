'use strict'
const A=require('node:assert/strict'),D=require('node:sqlite').DatabaseSync,lib=require('../server/modules/emby/speed-catalog')
const h=new D(':memory:'),titles=new D(':memory:'),m=new D(':memory:')
h.exec('create table routes(id text primary key,refs text,ts int);create table catalogue_hint(id text primary key,descriptors text,updated int)')
titles.exec('create table episodes(id text,sid text,sn int,en int,stop int,reason text,ok int,title text,info text);create table shows(id text,title text,reason text,meta text)')
m.exec('create table movies(id text,title text,yr int);create table checks(id text,ok int,reason text)')
const series={one:(q,...v)=>titles.prepare(q).get(...v),query:(q,...v)=>titles.prepare(q).all(...v)}
const coord={s:'default',t:'alpha',f:'standard',v:'12',i:0}
const stale={Id:'old'}
const ref=v=>'yunvod/'+Buffer.from(JSON.stringify(v)).toString('base64url')
const unpack=q=>({ref:ref({...coord,e:'expired'})})
const line={flag:'standard',episodeCount:3,items:[1,2,3].map(n=>({index:n,name:'第'+n+'集',ref:ref({...coord,i:n-1})}))}
const site={key:'alpha',source:'yunvod/default',data:{list:[{type_name:'短剧'}]},detail:{vodId:'12',name:'一次检查',year:2024,lines:[line]}}
const x={source:site.source,key:site.key,vodId:'12',flag:line.flag}
let allowed=true
const agg={ensureDomain:()=>({selection:{enabled:allowed?[x]:[]}}),detail:async()=>({ok:true,sites:[site]})}
const ctx={h,movies:m,agg,series,pack:x=>x,hash:x=>x,unpack}
const sid='hongguo_12_tv',eid=sid+'_s1_e2'
titles.prepare('insert into shows values(?,?,?,?)').run(sid,site.detail.name,'已取得分集','{"year":2024}')
for(const n of [1,2,3])titles.prepare('insert into episodes values(?,?,1,?,null,?,1,?,?)').run(sid+'_s1_e'+n,sid,n,'三段通过','第'+n+'集','{}')
const push=(k,ts=Date.now())=>h.prepare('insert or replace into routes values(?,?,?)').run(k,JSON.stringify([stale]),ts)
const pick=()=>lib.recover(ctx,eid)
;(async()=>{
 A.equal(lib.coords(stale,()=>({ref:'other/key'})),null)
 for(const v of [{v:'not/a-number'},{s:'other'},{f:'http://bad'},{t:''}])A.equal(lib.coords(stale,()=>({ref:ref({...coord,...v})})),null)
 const result=lib.coords(stale,unpack)
 A(!('e'in result));A(!JSON.stringify(result).includes('expired'))
 push(sid+'_s2_e2');push('hongguo_123_tv_s1_e1')
 A(!(await pick()))
 push(sid+'_s1_e1',Date.now()-90000000)
 A(!(await pick()))
 push(sid+'_s1_e1')
 const hit=await pick()
 A.equal(hit.length,1);A.equal(hit[0].Id,line.items[1].ref);A.equal(hit[0]._hint.target,'第2集')
 allowed=false;A(!(await pick()));allowed=true
 site.detail.year=2018;A(!(await pick()));site.detail.year=2024
 site.detail.name='另一个节目';A(!(await pick()));site.detail.name='一次检查'
 line.items.reverse();A(!(await pick()));line.items.reverse()
 const last=line.items.pop();A(!(await pick()));line.items.push(last)
 line.items[1].name='第2–3集';A(!(await pick()));line.items[1].name='第2集'
 site.detail.lines.push(line);A(!(await pick()));site.detail.lines.pop()
 titles.exec("update shows set reason='分集变化待复核'");A(!(await pick()))
 titles.exec("update shows set reason='已取得分集';update episodes set reason='分集方式变更' where en=2");A(!(await pick()))
 const t={type:'tv',title:'例子',year:2018,seasonYear:2024,sn:2,en:3,layout:[1,2,3]}
 site.detail.name='例子第二季';site.data.list[0].type_name='电视剧'
 A.equal(lib.select(site,x,t).target.index,3)
 site.detail.name='例子第一季';A(!lib.select(site,x,t))
 site.detail.name='例子';A(!lib.select(site,x,t))
 site.data.list[0].type_name='剧情片';line.items=[{index:1,ref:ref(coord),name:'正片'}];line.episodeCount=1
 const f={type:'movie',title:'例子',year:2024}
 A(lib.select(site,x,f));line.items[0].name='预告';A(!lib.select(site,x,f));line.items[0].name='正片'
 site.detail.year=2023;A(!lib.select(site,x,f))
 site.detail.year=2024;site.detail.name='另一个节目';A(!lib.select(site,x,f))
 console.log('PASS refreshed directory lookup: layout, episode, same-title collision, retired status, disabled site, time limit, movie and season checks')
})().finally(()=>{titles.close();m.close();h.close()}).catch(e=>{console.error(e.stack);process.exitCode=1})
