// Adapted for Infuse, 2026-12-29. SPDX-License-Identifier: AGPL-3.0-only
'use strict'
const movies=require('./movie-index'),series=require('./series-index')
const bad=new Map(),good=new Map()
const media=id=>/^(tmdb_\d+_movie|(?:tmdb|hongguo)_\d+_tv_s\d+_e\d+)$/.test(id)
function enabled(req){return [18086,18088].includes(req.socket.localPort)&&/Infuse/i.test(req.headers['user-agent']||'')}
function remember(table,id,obj){
 if(table.size>=512)table.delete(table.keys().next().value)
 table.set(id,obj)
}
function status(id,resolveOld=false){
 const now=Date.now()
 if(good.get(id)>now&&!id.endsWith('_e99999'))return 1
 const row=id.endsWith('_movie')?movies.open().prepare('select ok,checked,due,reason from checks where id=?').get(id):
 series.one('select ok,checked,due,reason from episodes where id=?',id)
 const b=bad.get(id)
 if(b?.until>now&&!(row?.ok&&row.checked>b.ts&&row.reason==='三段通过'))return -1
 if(!row)return 0
 if(row.reason==='时长不符待复核'&&!resolveOld)return -1
 if(row.reason==='分集方式变更')return resolveOld&&/^hongguo_\d+_tv_s1_e99999$/.test(id)?0:-1
 if(row.checked&&row.reason!=='三段通过'&&(!row.ok||now-row.checked<120000))return -1
 if(row.ok&&row.reason==='三段通过')return 1
 return 0
}
// Only retry stale failures for an explicit Play request. Never retest
// a retired episode shape, and do not let repeated requests hammer a source.
function retry(id){
 if(!media(id)||bad.get(id)?.until>Date.now())return false
 const row=id.endsWith('_movie')?movies.open().prepare('select reason,checked from checks where id=?').get(id):
 series.one('select reason,checked from episodes where id=?',id)
 return !!row&&row.reason!=='分集方式变更'&&Date.now()-row.checked>180000
}
function pass(id){bad.delete(id);remember(good,id,Date.now()+120000)}
function miss(id,reason){
 if(!media(id))return
 const t=Date.now()
 good.delete(id)
 remember(bad,id,{ts:t,until:t+(reason==='no-source'?180000:45000)})
 if(id.endsWith('_movie'))movies.open().prepare("update checks set priority=99,due=0,best=null where id=? and (checked<? or ok=1) and lease<=?").run(id,t-600000,t)
 else series.run("update episodes set priority=99,due=0 where id=? and (checked<? or ok=1) and lease<=? and reason is not '分集方式变更'",id,t-600000,t)
 if(id.startsWith('hongguo_')&&reason==='no-source'){
  series.run("update shows set priority=max(priority,100),due=0 where id=? and checked<?",id.split('_s')[0],t-60000)
 }
 console.log('Infuse unavailable',id,reason)
}
function clean(req,out,query){
 if(req.socket.localPort!==18086||!enabled(req))return
 const rows=Array.isArray(out.body)?out.body:out.body?.Items
 if(!Array.isArray(rows))return
 const search=!!(query?.get('SearchTerm')||query?.get('SearchTermStartsWith'))
 const result=[]
 for(const item of rows){
 if(!media(item.Id)||item.publicOnly){result.push(item);continue}
 const v=status(item.Id)
 if(v<0&&(search||item.Type==='Episode'||Array.isArray(out.body)))continue
 if(v<0){result.push({...item,Name:item.Name+' · 暂无线路',CanPlay:false,PlayAccess:'None',MediaSourceCount:0,MediaSources:[],Path:undefined,LocationType:'Virtual'});continue}
 if(search&&item.Type==='Movie'){
 if(v===1)result.push(item)
 }else result.push(item)
 }
 if(Array.isArray(out.body))out.body=result
 else{
 if(Number.isFinite(out.body.TotalRecordCount))out.body.TotalRecordCount-=rows.length-result.length
 out.body.Items=result
 }
}
module.exports={retry,enabled,media,status,pass,miss,clean}
