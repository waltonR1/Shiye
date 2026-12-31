// UTF-8, stored ZIP entries. One download, no external service or library.
const table=Uint32Array.from({length:256},(_,v)=>{
 for(let i=0;i<8;i++)v=(v>>>1)^((v&1)?0xedb88320:0)
 return v
})
function crc(bytes:Uint8Array){
 let v=0xffffffff
 for(const b of bytes)v=(v>>>8)^table[(v^b)&255]
 return (v^0xffffffff)>>>0
}
function header(...fields:number[]){
 const b=new Uint8Array(fields.length*2),d=new DataView(b.buffer)
 fields.forEach((n,i)=>d.setUint16(i*2,n,true))
 return b
}
export function zip(files:{name:string,text:string|Uint8Array<ArrayBuffer>}[]){
 if(!files.length||files.length>=65535)throw Error('项目为空或文件过多')
 const enc=new TextEncoder(),body:BlobPart[]=[],central:BlobPart[]=[]
 let offset=0,size=0
 for(const f of files){
  const name=enc.encode(f.name),bytes=typeof f.text==="string"?enc.encode(f.text):f.text,sum=crc(bytes),n=bytes.length
  const common=[20,2048,0,0,33,sum,sum>>>16,n,n>>>16,n,n>>>16,name.length,0]
  const local=header(0x4b50,0x0403,...common)
  const record=header(0x4b50,0x0201,20,...common,0,0,0,0,0,offset,offset>>>16)
  body.push(local,name,bytes);central.push(record,name)
  offset+=local.length+name.length+n;size+=name.length+record.length
  if(size+offset>=0xffffffff)throw Error('导出内容过大，请分会话导出')
 }
 return new Blob([...body,...central,header(0x4b50,0x0605,0,0,files.length,files.length,size,size>>>16,offset,offset>>>16,0)],{type:'application/zip'})
}