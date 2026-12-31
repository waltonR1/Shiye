import {projectConversation} from '../render/project-conversation.mjs'
import {visibleMessage} from './import-capture.mjs'

// The version response contains superseded turns only. Never add its system
// rows to the main pagination index, or infer subsequent turns on an old reply.
export function addVersions(data,raw,records,prior){
  const history=raw.versionHistory
  const health=data.health
  const valid=id=>typeof id==='string'&&/^[\w-]{1,128}$/.test(id)&&!(id in Object.prototype)
  const origin=records.find(m=>m.author.role==='user'&&valid(m.metadata?.branching_from_conversation_id))?.metadata
  if(origin&&origin.branching_from_conversation_id!==data.id){
    health.origin={id:origin.branching_from_conversation_id,title:typeof origin.branching_from_conversation_title==='string'?origin.branching_from_conversation_title.slice(0,200):''}
  }else if(prior?.origin)health.origin=prior.origin
  const main=data.messages.map(m=>m.id)
  const known=new Set([...main,...records.map(m=>m.id)])
  const paths=[],hidden=[]
  let gaps=(prior?.versionGaps||0)+(history?.issues?.length||0)
  for(const group of history?.groups||[]){
    const i=main.indexOf(group.anchor)
    const prompt=data.messages[i]
    if(prompt?.role!=='user'||!Array.isArray(group.versions)||!group.versions.length){gaps++;continue}
    for(const path of group.versions){
      try{
        const [question,...answers]=path.filter(visibleMessage)
        if(question?.id!==group.anchor||question.author.role!=='user'||
           JSON.stringify(question.content)!==JSON.stringify(prompt.details.content)||
           !answers.length||new Set(answers.map(m=>m.id)).size!==answers.length||
           answers.some(m=>m.author.role!=='assistant'||!valid(m.id)||known.has(m.id)||
            !['text','multimodal_text'].includes(m.content.content_type)))throw Error()
        const {messages}=projectConversation({conversation:{id:data.id},messages:answers,records:path})
        if(messages.some(m=>!m.source.trim()))throw Error()
        for(const m of messages){
          known.add(m.id)
          m.files=[]
          m.versionOnly=true
          hidden.push(m)
        }
        paths.push([...main.slice(0,i+1),...messages.map(m=>m.id)])
      }catch{gaps++}
    }
  }
  if(gaps){health.versionGaps=gaps;health.warning=true}
  if(paths.length){
    data.hidden=hidden
    data.paths=[...paths,main]
    data.branches=[main.at(-1),...paths.map(path=>path.at(-1))]
  }
  return data
}
