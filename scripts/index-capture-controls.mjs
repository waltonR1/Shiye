import fs from 'node:fs';
import {parseDocument,DomUtils} from 'htmlparser2';
const [file,dest]=process.argv.slice(2);
const pack=JSON.parse(fs.readFileSync(file,'utf8'));
const groups=[],missing=[],unknown=[],mismatches=[];
const counts={};
const roleOf=n=>n.attribs.role||n.name;
const isChoice=r=>['radio','checkbox'].includes(r);
const text=n=>n?DomUtils.textContent(n).trim():'';
for(const id of pack.network.visibleIds){
  const s=pack.snapshots[id];
  if(!s)continue;
  const nodes=DomUtils.findAll(n=>isChoice(roleOf(n))||['radio','checkbox'].includes(n.attribs.type)&&n.name==='input',parseDocument(s.dom).children);
  const captured=s.controls.filter(c=>isChoice(c.role)||isChoice(c.type));
  if(nodes.length!==captured.length){mismatches.push(id);continue;}
  const choices=[];
  for(const [i,node] of nodes.entries()){
    const c=captured[i],role=isChoice(c.role)?c.role:c.type;
    if((node.attribs['aria-checked']!=null&&node.attribs['aria-checked']!==c.checked)||
      (roleOf(node)!==role&&node.attribs.type!==role))mismatches.push(id);
    let labelNode=node.parent,group=node.parent;
    while(labelNode&&labelNode.name!=='label')labelNode=labelNode.parent;
    while(group&&!['radiogroup','group'].includes(group.attribs?.role)&&group.attribs?.['data-d-component']!=='radio-group')group=group.parent;
    const linked=node.attribs.id&&node.parent.children.find(n=>n.name==='label'&&n.attribs.for===node.attribs.id);
    const label=c.label||text(labelNode||linked);
    if(!label)missing.push([id,i]);
    if(!['true','false','mixed'].includes(c.checked))unknown.push([id,i]);
    counts[role]=(counts[role]||0)+1;
    choices.push({index:i,role,label,checked:c.checked,group:group?nodes.findIndex(n=>DomUtils.findOne(item=>item===n,group.children)):null,
      labelSource:c.label?'control':labelNode?'ancestor-label':linked?'label-for':'unknown'});
  }
  if(choices.length)groups.push({id,choices});
}
const report={conversationId:pack.conversationId,source:'rendered-dom-at-capture',counts,missing,unknown,mismatches,groups};
fs.writeFileSync(dest,JSON.stringify(report,null,2));
console.log(counts,'messages',groups.length,'empty labels',missing.length,'unknown states',unknown.length,'mismatches',mismatches.length);
