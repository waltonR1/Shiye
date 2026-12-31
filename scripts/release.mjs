import path from 'node:path'
import fs from 'node:fs'
import {createHash} from 'node:crypto'
import {zip} from '../viewer/src/zip.mts'
import assert from 'node:assert/strict'

const {version}=JSON.parse(fs.readFileSync('package.json'))
const build='output/capture-extension/',out='output/releases/'
const manifest=JSON.parse(fs.readFileSync(build+'manifest.json'))
assert.equal(manifest.version,version)
assert.match(version,/^\d+\.\d+\.\d+$/)
const index=fs.readFileSync(build+'viewer/index.html','utf8')
const assets=Array.from(index.matchAll(/(?:href|src)="\.\/(assets\/[\w-]+\.(?:js|css|png))"/g),m=>'viewer/'+m[1])
assert.equal(assets.length,3)
const chrome=['manifest.json','local.js','outbox.js',manifest.background.service_worker,
 ...new Set(manifest.content_scripts.flatMap(x=>x.js)),...Object.values(manifest.icons),
 'viewer/index.html','viewer/THIRD-PARTY.txt',...assets]

// GitHub provides the source archives from the tag. Only package runtime files.
assert.equal(new Set(chrome).size,chrome.length)
const entries=chrome.sort().map(name=>{
 assert.match(name,/^[\w./-]+$/)
 assert(!name.startsWith('/')&&!name.includes('..'))
 const file=build+name
 assert(fs.lstatSync(file).isFile())
 assert.equal(fs.realpathSync(file),path.resolve(file))
 return {name,text:fs.readFileSync(file)}
})
const bytes=Buffer.from(await zip(entries).arrayBuffer())
const filename='Shiye-'+version+'-chrome.zip'
const digest=createHash('sha256').update(bytes).digest('hex')
fs.mkdirSync(out,{recursive:true})
fs.writeFileSync(out+filename,bytes)
fs.writeFileSync(out+'SHA256SUMS.txt',digest+'  '+filename+'\n')
console.log(filename,entries.length,'files',bytes.length,'bytes')
