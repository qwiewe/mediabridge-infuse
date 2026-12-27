'use strict'
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const data=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'mb-test-'))
process.env.DATA_DIR=data
delete process.env.MB_MIRROR_USER
delete process.env.MB_CLIENTS
delete process.env.MB_AUDIT
const mod='../server/modules/emby/'
const inst=require(mod+'instance'),db=require(mod+'db'),movie=require(mod+'movie-index'),show=require(mod+'series-index')
const service=require(mod+'service'),access=require(mod+'access')
const random=()=>require('node:crypto').randomBytes(24).toString('base64url')
async function test(){
 assert.equal(access.allowed('127.0.0.1'),true)
 assert.equal(access.allowed('203.0.113.1'),false)
 const a=await inst.add({name:'online',port:18086}),b=await inst.add({name:'library',port:18088})
 const title='Example',id='tmdb_1_movie'
 movie.request([{id,title,type:'movie'}],title)
 const listed=()=>movie.page(new URLSearchParams(),20,true).total
 assert.equal(listed(),0)
 movie.record({id,status:'三段通过'});assert.equal(listed(),1)
 for(let i=0;i<2;i++)movie.record({id,status:'failed'})
 assert.equal(listed(),0)
 show.queue('tmdb_2_tv','Example Show','电视剧',1)
 assert.equal(show.one('select count(*) n from shows').n,1)
 for(const x of [a,b])inst.runWith(x,()=>{db.listAccounts();db.addAccount('demo',random())})
 const set=(v)=>inst.runWith(a,()=>db.upsertPlayback(1,id,{positionTicks:v}))
 const get=()=>inst.runWith(b,()=>db.getPlayback(1,id)?.position_ticks)
 set(1);assert.equal(get(),undefined)
 process.env.MB_MIRROR_USER='other'
 set(2);assert.equal(get(),undefined)
 process.env.MB_MIRROR_USER='demo'
 set(3);assert.equal(get(),3)
 inst.runWith(b,()=>db.updateAccount(1,{username:'other'}))
 set(4);assert.equal(get(),3)
 inst.runWith(b,()=>{db.updateAccount(1,{username:'demo'});db.addAccount('second',random())})
 set(5);assert.equal(get(),3)
 assert.ok(inst.runWith(b,()=>service.getViews().body.Items.some(x=>x.Name==='已验证电影')))
 console.log('PASS clean index, demotion, two instances, opt-in progress and account isolation')
}
test().finally(()=>{inst.closeAll();fs.rmSync(data,{recursive:true,force:true})}).catch(err=>{console.error(err);process.exitCode=1})
