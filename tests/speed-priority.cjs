'use strict'
const fs=require('fs'),A=require('node:assert/strict')
const queueSrc=fs.readFileSync(require('path').join(__dirname,'../server/modules/emby/segment-cache.js'),'utf8')
const run=new Function('require','process',queueSrc.slice(0,queueSrc.indexOf('function segment('))+';return limited;')(m=>m==='node:fs'?{readFileSync:()=>0}:require(m),{env:{}})
const jobs=[],started=[]
async function test(){
 for(let j=0;j<8;j++){
   const p=run(()=>new Promise(r=>{started.push(j);jobs[j]=r}),j===7?()=>true:null)
   p.catch(()=>{})
 }
 A.deepEqual(started,[0,1,2,3,4])
 jobs[0]();await new Promise(setImmediate);A.equal(started[5],7)
 jobs[1]();await new Promise(setImmediate);A.equal(started[6],5)
 jobs[2]();await new Promise(setImmediate);A.equal(started[7],6)
 for(const f of jobs)f()
 await new Promise(setImmediate)
 A.equal(await run(async()=>123),123)
 await A.rejects(run(async()=>{throw Error('expected')}))
 A.equal(await run(async()=>456),456)
 console.log('PASS foreground requests precede pending thumbnail reads, idle reads remain FIFO and all slots released')
}
test().catch(e=>{console.error(e.stack);process.exitCode=1})
