const assert=require('node:assert/strict'),fs=require('fs')
const d=fs.mkdtempSync(require('os').tmpdir()+'/vod-health-')
process.env.DATA_DIR=d
const h=require('../server/modules/emby/route-health'),id='tmdb_1_tv_s1_e4',other='tmdb_1_tv_s1_e3',a={Id:'mbp:a'},b={Id:'mbp:b'},c={Id:'mbp:c'}
const add=(m,ms,why='')=>h.sample(id,h.hash(m.Id),ms,why)
add(a,4300);add(b,820);add(c,2500)
assert.deepEqual(h.order(id,[a,b,c]).hot,[b,c,a])
add(b,0,'segment');assert.deepEqual(h.order(id,[a,b,c]),{hot:[c,a],cold:[b]})
assert.deepEqual(h.order(other,[a,b]).hot,[a,b])
assert.equal(h.order(id,[b]).hot.length,1)
assert.equal(h.order(id,[b,a],true).hot.length,2)
const until=h.open().prepare('select until from health where k=?').get(h.hash(b.Id)).until
add(b,0,'segment');assert(h.open().prepare('select until from health where k=?').get(h.hash(b.Id)).until>until)
add(b,700);assert.equal(h.order(id,[a,b,c]).hot[0],b)
h.remember(id,[a,b,c],h.hash(b.Id));assert.equal(h.recall(id)[0].Id,b.Id);assert.equal(h.recall(other),null)
h.open().prepare('update routes set ts=0').run();assert.equal(h.recall(id),null)
assert(!h.playing());h.prioritize();assert(h.playing())
h.open().close();fs.rmSync(d,{recursive:true})
console.log('speed, isolation, cooldown, retry, recovery, ref expiry and bandwidth tests passed')
