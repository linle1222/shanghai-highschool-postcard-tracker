import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';

export function syncDirectory(dir){if(process.platform!=='win32'){const fd=fs.openSync(dir,'r');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}}
export function acquireWriter(file){
  const actual=fs.realpathSync(file);if(fs.statSync(actual).nlink!==1)throw Error('Hard-linked logistics file is not supported');
  const dir=actual+'.writer-lock',owner={nonce:randomUUID(),pid:process.pid,host:os.hostname(),file:actual};
  fs.mkdirSync(dir,{mode:0o700}); // Atomic across processes, regardless of auth DB path.
  // A recovery that has just released the old writer claim may still be
  // finishing its own cleanup. Never overlap that maintenance window.
  if(fs.existsSync(actual+'.recovery-lock')){fs.rmdirSync(dir);throw Error('Offline recovery is still running');}
  const ownerPath=path.join(dir,'owner.json'),fd=fs.openSync(ownerPath,'wx',0o600);
  try{fs.writeFileSync(fd,JSON.stringify(owner));fs.fsyncSync(fd);}finally{fs.closeSync(fd);}syncDirectory(dir);syncDirectory(path.dirname(dir));
  const assertOwned=()=>{const current=JSON.parse(fs.readFileSync(ownerPath,'utf8'));if(current.nonce!==owner.nonce||current.pid!==process.pid)throw Error('Writer claim lost');};
  return {file:actual,dir,owner,assertOwned,release(){assertOwned();fs.unlinkSync(ownerPath);fs.rmdirSync(dir);syncDirectory(path.dirname(dir));}};
}
export function assertStopped(owner){
  if(owner.host!==os.hostname()||!Number.isInteger(owner.pid)||owner.pid<=0)throw Error('Cannot verify previous writer on this host');
  try{process.kill(owner.pid,0);}catch(e){if(e.code==='ESRCH')return;throw Error('Cannot establish writer termination');}
  throw Error('Previous writer process is still alive (or PID reused); refusing recovery');
}
