import type {Attachment} from './attachments.mjs'
export type PackageType='full'|'delta'|'files'|'legacy'
export type ArchiveMeta={
  platform:string;sourceId:string;id:string;modelVersion:number;type:PackageType
  orderedIds:string[];visibleIds:string[];baseKey?:string;nextKey?:string
  exportedAt?:string;recoverable:boolean;controlsMissing?:boolean
}
export type RecordIndex={id:string;visible:boolean;role?:string;parentId?:string;time?:number;type?:string}
export type ArchiveIdentity={platform?:string;sourceId?:string;modelVersion?:number;records?:RecordIndex[]}
export function inspectArchive(raw:unknown):ArchiveMeta
export function loadArchive(raw:unknown,base?:unknown):Promise<Conversation>
export function platformName(platform?:string):string
export function storageKey(platform:string,sourceId:string):string
export function validKey(id:string):boolean
export const modelVersion:1

export function retainResources(platform:string|undefined,old:Message,next:Message):void

export type DNode = {type:string;tag?:string;attrs?:Record<string,unknown>;children?:DNode[];html?:string;value?:string;source?:string;reason?:string};
export type Block = {html:string}|{component:DNode}|{unresolved:DNode};
export type Citation={fileId?:string;start?:number;end?:number;links?:{title:string;url:string}[];name:string;ref:string;range:string;rows:{number:number;text:string}[];excerpt:string;status:string}
export type Message = {versionOnly?:boolean;deepseek?:{parent?:string|null;thought:string;thoughtHtml:string;unsupported:string[];sources:{index?:number;url?:string;title:string;site:string;snippet:string}[]};interaction?:{metaRoot?:unknown;observed?:unknown};interruption?:string;fileCites?:Citation[];id:string;role:string;type:string;channel?:string;time?:number;blocks:Block[];source:string;questions:string[];files?:Attachment[];
  media?:{src:string;alt:string}[];unmatched?:boolean;fallbackText?:string;
  thinkingLabel?:string;projection?:{fallback?:boolean;parseError?:string};details?:{content?:unknown;attachments?:{name:string;mime_type?:string}[]}};
export type Conversation = ArchiveIdentity & {hidden?:Message[];branches?:string[];health?:any;schemaVersion?:number;id?:string;title:string;projectId?:string;messages:Message[];point?:Checkpoint|Pick<Checkpoint,'key'>};

export type Checkpoint={id:string;key:string;tail:string[];records:[string,string][]}
export interface PlatformAdapter {
  id:string
  name:string
  describe(raw:unknown):Omit<ArchiveMeta,'id'|'platform'|'modelVersion'>
  decode(raw:unknown,meta:ArchiveMeta,base?:Conversation):Promise<Conversation>
  records(raw:unknown,meta:ArchiveMeta):RecordIndex[]
  retainResources?(old:Message,next:Message):void
  maintenance?:{
    content(raw:unknown):unknown
    canReplace?(raw:unknown,prior:unknown):boolean
    rowIndex(raw:unknown):Map<string,unknown>
    covers(old:unknown,next:unknown,index:Map<string,unknown>):void
    extend(base:unknown,delta:unknown):unknown
    prefixPoint(raw:unknown,delta:unknown,position:number,index:Map<string,unknown>):Promise<Checkpoint>
  }
}
export function createRegistry(adapters:PlatformAdapter[]):{
  inspect:typeof inspectArchive
  load:typeof loadArchive
  adapter:(id:string)=>PlatformAdapter
}
export const registry:ReturnType<typeof createRegistry>
