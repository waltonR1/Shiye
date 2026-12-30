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
 ...manifest.content_scripts.flatMap(x=>x.js),...Object.values(manifest.icons),
 'viewer/index.html','viewer/THIRD-PARTY.txt',...assets]

// Explicit review list. Never recurse through the user's checkout or downloads.
const source=`.gitignore
README.md
docs/INSTALL.md
docs/PRIVACY.md
docs/images/preview.png
extension/background.js
extension/capture.js
extension/checkpoint.js
extension/file-panel.js
extension/file-response.js
extension/files.js
extension/history.js
extension/icons/128.png
extension/icons/16.png
extension/icons/24.png
extension/icons/256.png
extension/icons/32.png
extension/icons/48.png
extension/icons/64.png
extension/icons/shiye.svg
extension/image-capture.js
extension/image-model.js
extension/local.js
extension/manifest.json
extension/observe-pages.js
extension/outbox.js
extension/verify-auto-files.mjs
extension/verify-background.mjs
extension/verify-images.mjs
extension/verify-pending.mjs
extension/verify-pagination.mjs
package-lock.json
package.json
scripts/PAGE-CAPTURE.md
scripts/chat-render.mjs
scripts/check-capture.mjs
scripts/compare-captures.mjs
scripts/icons.mjs
scripts/index-capture-controls.mjs
scripts/index-capture-images.mjs
scripts/prepare-page-capture.mjs
scripts/release.mjs
scripts/verify-attachment-downloads.mjs
viewer/index.html
viewer/markdown.test.mjs
viewer/src/App.vue
viewer/src/ArchiveIcon.vue
viewer/src/DslNode.vue
viewer/src/Picker.vue
viewer/src/Search.vue
viewer/src/Shelf.vue
viewer/src/archive.css
viewer/src/attachments.d.mts
viewer/src/attachments.mjs
viewer/src/contrast.mts
viewer/src/controls.css
viewer/src/dsl-evaluator.mjs
viewer/src/dsl-parser.mjs
viewer/src/extension.d.mts
viewer/src/extension.mjs
viewer/src/icon-map.ts
viewer/src/import-capture.d.mts
viewer/src/import-capture.mjs
viewer/src/increment.d.mts
viewer/src/increment.mjs
viewer/src/library.ts
viewer/src/main.ts
viewer/src/markdown.d.mts
viewer/src/markdown.mjs
viewer/src/personal.ts
viewer/src/project-conversation.d.mts
viewer/src/project-conversation.mjs
viewer/src/shelf.css
viewer/src/zip.mts
viewer/tsconfig.json
viewer/verify-attachments.mjs
viewer/verify-capture.mjs
viewer/verify-file-errors.mjs
viewer/verify-markdown.mjs
viewer/verify-package.mjs
viewer/vite.config.mts`.split(/\r?\n/)
// Fail closed when a new viewer module has not been reviewed for distribution.
for(const file of fs.readdirSync('viewer/src')){
 if(/\.(?:ts|mts|mjs|css|vue)$/.test(file))
  assert(source.includes('viewer/src/'+file),'Review missing source entry: viewer/src/'+file)
}
fs.mkdirSync(out,{recursive:true})
const sums=[]
for(const [kind,root,names] of [['source','',source],['chrome',build,chrome]]){
 const entries=names.sort().map(name=>{
  assert.match(name,/^[\w./-]+$/)
  assert(!name.startsWith('/')&&!name.includes('..'))
  const file=root+name
  assert(fs.lstatSync(file).isFile())
  assert.equal(fs.realpathSync(file),path.resolve(file))
  return {name,text:fs.readFileSync(file)}
 })
 assert.equal(new Set(names).size,names.length)
 const bytes=Buffer.from(await zip(entries).arrayBuffer())
 const filename='Shiye-'+version+'-'+kind+'.zip'
 fs.writeFileSync(out+filename,bytes)
 sums.push(createHash('sha256').update(bytes).digest('hex')+'  '+filename)
 console.log(filename,entries.length,'files',bytes.length,'bytes')
}
fs.writeFileSync(out+'SHA256SUMS.txt',sums.join('\n')+'\n')
