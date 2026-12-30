// Used by both the extension service worker and the full-page viewer.
globalThis.archiveStore=async function(dbName,table,mode,operation){
  const db=await new Promise((resolve,reject)=>{
    const r=indexedDB.open(dbName,1);
    r.onupgradeneeded=()=>r.result.createObjectStore(table,table==='pending'?{keyPath:'digest'}:undefined);
    r.onsuccess=()=>resolve(r.result);
    r.onerror=()=>reject(r.error);
  });
  try{
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction(table,mode),req=operation(tx.objectStore(table));
      tx.oncomplete=()=>resolve(req.result);
      tx.onabort=()=>reject(tx.error);
    });
  }finally{db.close()}
};
globalThis.archiveSetting=(key,value)=>archiveStore('archive-options','options',value===undefined?'readonly':'readwrite',s=>value===undefined?s.get(key):s.put(value,key));
globalThis.archiveQueue=(mode,fn)=>archiveStore('archive-outbox','pending',mode,fn);