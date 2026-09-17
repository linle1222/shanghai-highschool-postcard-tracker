import {createHash} from 'node:crypto';
import {AuthError} from './errors.mjs';

export class WindowLimiter {
  constructor({now=()=>Date.now(),windowMs=15*60000,maxKeys=10000}={}){this.now=now;this.windowMs=windowMs;this.maxKeys=maxKeys;this.entries=new Map();}
  consume(key,limit){
    const now=this.now();
    for(const [k,v] of this.entries)if(v.until<=now)this.entries.delete(k);
    let entry=this.entries.get(key);
    if(!entry){
      if(this.entries.size>=this.maxKeys)throw new AuthError(429,'RATE_LIMITED','请求较多，请稍后重试',60);
      entry={count:0,until:now+this.windowMs};this.entries.set(key,entry);
    }
    if(entry.count>=limit)throw new AuthError(429,'RATE_LIMITED','尝试次数较多，请稍后重试',Math.max(1,Math.ceil((entry.until-now)/1000)));
    entry.count++;
  }
  clear(key){this.entries.delete(key);}
}
export function loginKey(ip,username){
  const name=typeof username==='string'?username.trim().toLowerCase().slice(0,128):'';
  return 'login:'+ip+':'+createHash('sha256').update(name).digest('hex');
}
