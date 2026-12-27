'use strict'
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'mb-boot-'))
process.env.DATA_DIR=dir
const i=require('../server/modules/emby/instance')
const {spawn}=require('node:child_process')
const pause=ms=>new Promise(res=>setTimeout(res,ms))
async function run(){
 let child
 try{
  for(const port of [18086,18088])await i.add({name:'demo-'+port,port})
  child=spawn(process.execPath,['server.js'],{env:{...process.env,WEB_HOST:'127.0.0.1',WEB_PORT:'8088',MB_AUDIT:'1',MB_CLIENTS:'',PANEL_NOTICE_URL:'off'},stdio:['ignore','ignore','inherit']})
  for(let n=0;n<60;n++){
   if(child.exitCode!==null)throw Error('Server exited')
   const ready=await Promise.all([18086,18088].map(p=>fetch('http://127.0.0.1:'+p+'/System/Info/Public',{signal:AbortSignal.timeout(800)}).then(r=>r.ok).catch(()=>false)))
   if(ready.every(Boolean)&&fs.existsSync(path.join(dir,'vod-audit/results.sqlite')))break
   await pause(200)
  }
  for(const port of [18086,18088]){
   const url='http://127.0.0.1:'+port
   const pub=await fetch(url+'/System/Info/Public')
   assert.equal(pub.status,200)
   assert.ok((await pub.json()).Id)
   assert.equal((await fetch(url+'/Users/anonymous/Views')).status,401)
  }
  assert.ok(fs.existsSync(path.join(dir,'vod-audit/results.sqlite')))
  console.log('PASS HTTP boot, two public info endpoints, authentication checks and audit startup')
 }finally{
  if(child&&child.exitCode===null){
   const done=new Promise(resolve=>child.once('exit',resolve))
   child.kill('SIGTERM');await done
  }
  fs.rmSync(dir,{recursive:true,force:true})
 }
}
run().catch(e=>{console.error(e);process.exitCode=1})
