// Adapted for Infuse, 2026-12-27. SPDX-License-Identifier: AGPL-3.0-only
'use strict'
const {BlockList,isIPv4}=require('node:net')
const allow=new BlockList()
allow.addAddress('127.0.0.1')
for(const part of (process.env.MB_CLIENTS||'').split(',').map(s=>s.trim()).filter(Boolean)){
 const [ip,prefix='32',...extra]=part.split('/')
 if(!isIPv4(ip)||extra.length||!/^([1-9]|[12][0-9]|3[0-2])$/.test(prefix))throw new Error('Invalid MB_CLIENTS entry')
 allow.addSubnet(ip,Number(prefix),'ipv4')
}
exports.allowed=addr=>isIPv4(addr)&&allow.check(addr,'ipv4')
