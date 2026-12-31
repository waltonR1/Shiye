export function indexCapture<T>(raw:any,data:T):Promise<T>;
export function mergeDelta<T>(base:T,raw:any):Promise<T>;
export function health(raw:any,data:any,prior?:any):any
