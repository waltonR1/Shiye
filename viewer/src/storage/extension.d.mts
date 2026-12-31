export const embedded:boolean;
export function directoryStatus():Promise<string>;
export function chooseDirectory(change?:boolean):Promise<void>;
export function restore(load:Function,lookup:Function,incremental?:boolean):Promise<{count:number,errors:string[]}>;
export function migrateState():Promise<string>;
export function commit(point:unknown):Promise<unknown>;
export function drain(load:Function,entries:Function,status:(s:string,temporary?:boolean)=>void):Promise<string|undefined>;
export function listen(run:Function,migrate:Function):void;

export function loadProjects(apply:Function):Promise<void>;

export function legacyText(data:unknown):Promise<Map<string,string>>;

export function forgetPoint(id:string):Promise<void>

export function legacySources(data:unknown,needed:unknown[]):Promise<Map<string,{row:unknown,records:unknown[],snapshot:unknown}>>;

export type ArchiveOptions={dedup:boolean,compact:boolean}
export type Review={root:unknown,rows:{id:string,count:number,deltas:number,size:number,reclaim:number,remove:number,merged:boolean,issue:string,token:string}[]}
export function preferences():Promise<ArchiveOptions>
export function setPreferences(v:ArchiveOptions):Promise<void>
export function manageArchive(preview?:Review):Promise<Review>
