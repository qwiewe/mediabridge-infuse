// Adapted for Infuse, 2026-12-27. SPDX-License-Identifier: AGPL-3.0-only
'use strict'
const fs=require('node:fs'),path=require('node:path')
const dir=require('../../core/paths').DATA_DIR
module.exports=relative=>{
 const file=path.join(dir,relative)
 fs.mkdirSync(relative.endsWith('/')?file:path.dirname(file),{recursive:true,mode:0o700})
 return file
}
