import type {Attachment} from '../archive/attachments.mjs'
export function withArchivedFile<T>(cite:T,files:Attachment[]):Promise<T>
