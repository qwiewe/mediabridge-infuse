// Adapted for Infuse, 2026-12-29. SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const fs=require('fs'),{spawn}=require('child_process'),dir=require('./local-data')('vod-audit/');
let active=false;
module.exports=function(){
 if(active||process.env.MB_AUDIT!=='1')return
 active=true;
 function launch(){
 if(!require('./instance').list().some(x=>x.port===18086&&x.enabled!==false)||fs.existsSync(dir+'pause'))return setTimeout(launch,30000).unref();
 let fd,log;
 try{
 fd=fs.openSync(require('node:path').join(__dirname,'check.js'),'r');log=fs.openSync(dir+'worker.log','a',0o600);
 const proc=spawn('nice',['-n','12',process.execPath,'--no-warnings','--max-old-space-size=350','-'],{cwd:__dirname,env:{...process.env,UV_THREADPOOL_SIZE:'2',NODE_OPTIONS:[process.env.NODE_OPTIONS,'--v8-pool-size=1'].filter(Boolean).join(' '),MB_AUDIT_WORKER:'1'},stdio:[fd,log,log]});
 proc.on('error',e=>console.warn('audit spawn',e.code));
 proc.once('close',()=>setTimeout(launch,30000).unref());
 }catch(e){console.warn('audit start',e.code);setTimeout(launch,60000).unref()}
 finally{if(fd!=null)fs.closeSync(fd);if(log!=null)fs.closeSync(log)}
 }
 setTimeout(launch,5000).unref()
}
