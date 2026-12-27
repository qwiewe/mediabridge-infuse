// Adapted for Infuse, 2026-12-27. SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Database=require('node:sqlite').DatabaseSync;
const file=require('./local-data')('emby/movie-index.sqlite');
let db;
function open(){
 if(db)return db;
 db=new Database(file,{timeout:3000});
 db.exec("pragma journal_mode=WAL;pragma synchronous=NORMAL;create table if not exists movies(seq integer primary key,id text unique,title text,meta text,yr integer,score real);create index if not exists moviename on movies(title collate nocase,seq);create table if not exists pages(id text primary key,pos integer);");
 db.exec("create table if not exists checks(id text primary key,ok integer default 0,checked integer default 0,due integer default 0,fails integer default 0,priority integer default 0,reason text,added integer default 0,best text,lease integer default 0);create index if not exists todo on checks(priority desc,due); create index if not exists valid on checks(ok,added);create trigger if not exists watchMovies after insert on movies begin insert or ignore into checks(id) values(new.id);end;");
 return db
}
function add(rows){
 const d=open(),st=d.prepare("insert into movies(id,title,meta,yr,score) values(?,?,?,?,?) on conflict(id) do update set title=excluded.title,meta=excluded.meta,yr=excluded.yr,score=excluded.score where movies.meta is null or (excluded.score is not null and json_extract(excluded.meta,'$.poster') is not null)");
 d.exec('begin immediate');
 try{for(const x of rows)if(/^tmdb_\d+_movie$/.test(x.id)&&x.title)st.run(x.id,x.title,JSON.stringify(x),Number(x.year)||null,Number(x.rating)||null);d.exec('commit')}catch(e){d.exec('rollback');throw e}
}
function page(q,def=50,verified=false){
 const d=open(),get=k=>q.get(k)||'',start=Math.min(1e8,Math.max(0,Math.floor(Number(get('StartIndex'))||0))),limit=Math.min(2000,Math.max(1,Math.floor(Number(get('Limit'))||def)));
 const key=get('SortBy').split(',')[0].toLowerCase();
 const field=({sortname:'title collate nocase',name:'title collate nocase',communityrating:'score',productionyear:'yr',premieredate:'yr',datecreated:'seq'})[key];
 const sort=typeof field==='string'?field:'seq',order=get('SortOrder').toLowerCase()==='descending'?'desc':'asc';
 const where=[],args=[];const years=get('Years').split(',').filter(x=>/^\d{4}$/.test(x)).slice(0,100);
 if(years.length){where.push('yr in ('+years.map(()=>'?').join()+')');args.push(...years)}
 if(get('Ids')){const ids=get('Ids').split(',').slice(0,2000);where.push('id in ('+ids.map(()=>'?').join()+')');args.push(...ids)}
 if(verified){
 where.push('ok=1');
 if(get('SearchTerm')){where.push("instr(lower(title),lower(?))>0");args.push(get('SearchTerm'))}
 }
 const src=verified?'movies join checks using(id)':'movies';
 const condition=where.length?' where '+where.join(' and '):'';
 const total=d.prepare('select count(*) n from '+src+condition).get(...args).n;
 const rows=d.prepare('select * from '+src+condition+' order by '+(verified&&key==='datecreated'?'added':sort)+' '+order+',seq '+order+' limit ? offset ?').all(...args,limit,start);
 return {total,start,items:rows.map(x=>x.meta?{...JSON.parse(x.meta),added:x.added}:{id:x.id,type:'movie',title:x.title,providerIds:{Tmdb:x.id.split('_')[1]}})}
}
function request(items,term){
 add(items);
 const now=Date.now(),set=open().prepare("update checks set priority=max(priority,?),due=min(due,?) where id=? and checked<?");
 const ranked=items.slice().sort((a,b)=>Number(b.title===term)-Number(a.title===term));
 for(const [j,x] of ranked.slice(0,6).entries())set.run(j===0?100:20-j,now,x.id,now-600000);
}
function record(x){
 const now=Date.now(),d=open(),prev=d.prepare("select * from checks where id=?").get(x.id);if(!prev)return;
 const good=x.status==='三段通过',fails=good?0:prev.fails+1;
 const keep=good||prev.ok&&fails<2;
 const delay=good?7*86400:Math.min(86400*3,900*4**Math.min(5,fails-1));
 d.prepare("update checks set ok=?,checked=?,due=?,fails=?,priority=0,reason=?,added=?,best=?,lease=0 where id=?").run(+!!keep,now,now+1000*delay,fails,x.status,keep?(prev.added||now):0,good?x.best||null:prev.best,x.id)
}
function key(src){return require('crypto').createHash('sha256').update(String(src)).digest('hex').slice(0,24)}
function rank(id,rows){
 if(!/^tmdb_\d+_movie$/.test(id))return rows;
 const best=open().prepare('select best from checks where id=? and ok=1').get(id)?.best;
 return best?rows.sort((a,b)=>Number(key(b.Id)===best)-Number(key(a.Id)===best)):rows
}
let saved;
function refs(){
 if(saved)return saved;
 const fs=require('fs'),path=require('./local-data')('vod-audit/dual-v1/routes.sqlite');
 fs.closeSync(fs.openSync(path,'a',0o600));
 saved=new Database(path,{timeout:3000});
 saved.exec("create table if not exists routes(id text primary key,until integer,refs text);delete from routes where until<unixepoch()*1000");
 return saved
}
function remember(id,rows,best){
 if(!/^tmdb_\d+_movie$/.test(id)||!rows?.length||!best)return;
 const ids=rows.map(x=>x.Id).filter(x=>x?.startsWith('mbp:')&&x.length<4096);
 if(!ids.some(x=>key(x)===best))return;
 ids.sort((a,b)=>Number(key(b)===best)-Number(key(a)===best));
 refs().prepare("insert or replace into routes values(?,?,?)").run(id,Date.now()+12*3600000,JSON.stringify([...new Set(ids)].slice(0,8)))
}
function recall(id){
 const row=refs().prepare('select refs from routes where id=? and until>?').get(id,Date.now());
 return row?JSON.parse(row.refs).map(Id=>({Id})):null
}
module.exports={open,add,page,request,record,rank,key,remember,recall};
