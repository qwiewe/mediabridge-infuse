'use strict'
const M=require('../server/modules/emby/match-v13'),assert=require('node:assert/strict')
const map={'臺':'台','灣':'湾'}
assert.deepEqual(M.chineseTitles({titles:[{title:'臺灣',iso_3166_1:'TW'},{title:'片名',iso_3166_1:'CN'},{title:'無関係',iso_3166_1:'JP'}]},map),['片名','台湾'])
assert.deepEqual(M.chineseTitles({results:[{title:'别名',iso_3166_1:'CN'}]}),['别名'])
assert.deepEqual(M.chineseTitles(null),[])
const n={name:'测试节目',sn:2,en:2,year:2019,seasonYear:2024,total:4,date:'2024-02-02',type:'tv'}
const known={name:'样例电影',year:2020,found:{RunTimeTicks:72e9,People:[]}}
assert(M.movieOK({vod_name:'样例电影2020国语',vod_year:'2020',type_name:'剧情片'},known))
assert(!M.movieOK({vod_name:'样例电影2018',vod_year:'2020',type_name:'剧情片'},known))
assert(!M.movieOK({vod_name:'样例电影2020',vod_year:'2020',type_name:'电视剧'},known))
const test=async(name,v={},o={},labels=['第1集','第2集','第3集','第4集'])=>{
 const meta={vod_name:name,vod_id:'42',vod_year:'2024',type_name:'日韩剧',...v}
 const details={name,year:meta.vod_year,vodId:'42',lines:[{items:labels.map((name,j)=>({name,ref:'ref'+j}))}]}
 const site={key:'a',source:'yunvod/default'}
 const agg={ensureDomain:()=>({selection:{},params:{lineFilter:Math.random()}}),selectSites:()=>[site],loadSites:()=>({sources:[],sites:[site]}),
  aggregateSearch:()=>({sites:[{...site,data:{list:[meta]}}]}),detail:()=>({ok:true,sites:[{...site,detail:details,data:{list:[meta]}}]})}
 return M.extra(agg,{...n,...o})
}
;(async()=>{
 assert.equal((await test('测试节目2'))[0].detail.lines[0].target.ref,'ref1')
 assert.equal((await test('测试节目2',{type_name:'喜剧片'})).length,0)
 assert.equal((await test('测试节目2',{vod_year:'2023'})).length,0)
 assert.equal((await test('测试节目2',{},{total:8})).length,0)
 assert.equal((await test('测试节目2',{},{total:1},['第2集'])).length,0)
 assert.equal((await test('测试节目第三季')).length,0)
 assert.equal((await test('测试节目',{},{},['S01E02'])).length,0)
 assert.equal((await test('测试节目',{},{},['S02E02'])).length,1)
 assert.equal((await test('测试节目第二季',{},{},['20240202','20240202'])).length,0)
 assert.equal((await test('测试节目第二季',{},{},['20240202'])).length,1)
 assert.equal((await test('测试节目第二季',{},{sameDay:true},['20240202'])).length,0)
 assert.equal((await test('测试节目第二季',{},{},['第02集预告'])).length,0)
 console.log('PASS alias field variants, typed numeric seasons, date collisions, missing and duplicate targets')
})().catch(e=>{console.error(e);process.exit(1)})
