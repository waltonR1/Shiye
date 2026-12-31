export type Attachment={messageId:string;fileId:string;name:string;preview?:boolean;downloadName?:string;status:string;size?:number;bytes?:string;sha256?:string};
export function supplement<T>(data:T,pkg:unknown):T;
export function verifiedBytes(file:Attachment):Promise<Uint8Array<ArrayBuffer>>;