import type {Conversation,Message,PlatformAdapter} from '../archive/archive-model.mjs'
export function branchMessages(data:Conversation,leaf:string):Message[]
export function checkReplacement(previous:Conversation,next:Conversation):void
export const deepseek:PlatformAdapter
