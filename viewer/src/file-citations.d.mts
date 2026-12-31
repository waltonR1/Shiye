import type {Attachment} from './attachments.mjs'
export function withArchivedFile<T>(cite:T,files:Attachment[]):Promise<T>
