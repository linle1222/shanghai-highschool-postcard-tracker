import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {authConfig} from '../auth/config.mjs';
import {MODES} from '../operations/dependency-policy.mjs';

export function applicationConfig(env=process.env){
  const concurrency=env.CONCURRENCY_POLICY||'strict';if(!MODES.includes(concurrency))throw Error('CONCURRENCY_POLICY 无效');
  if(env.LOGISTICS_READ_ONLY!==undefined&&!['true','false'].includes(env.LOGISTICS_READ_ONLY))throw Error('LOGISTICS_READ_ONLY 无效');
  if(env.DEV_SIMULATION!==undefined&&env.DEV_SIMULATION!=='false')throw Error('B1 禁止模拟身份');
  const config=authConfig(env),port=Number(env.PORT||5173);
  if(!Number.isInteger(port)||port<1||port>65535)throw Error('PORT 无效');
  const statePath=path.resolve(env.LOGISTICS_STATE_PATH||'data/state.json');
  for(const file of [statePath,config.databasePath])if(!fs.existsSync(file)||!fs.statSync(file).isFile()||fs.lstatSync(file).isSymbolicLink())throw Error('必须提供既有物流文件和认证库，不自动初始化');
  return {...config,port,statePath,readOnly:env.LOGISTICS_READ_ONLY==='true',concurrency};
}
export function loadStore(file){
  let state=JSON.parse(fs.readFileSync(file,'utf8'));
  if(!state||typeof state.cycle!=='string'||!Array.isArray(state.schools)||!Array.isArray(state.routes)||!Array.isArray(state.events)||!Array.isArray(state.attempts)||!state.hubs)throw Error('物流文件结构无效');
  return {get:()=>state,save(next){
    const tmp=path.join(path.dirname(file),`.state-${randomUUID()}.tmp`);
    let fd;
    try{fd=fs.openSync(tmp,'wx',0o600);fs.writeFileSync(fd,JSON.stringify(next,null,2));fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;fs.renameSync(tmp,file);state=next;}
    finally{if(fd!==undefined)fs.closeSync(fd);if(fs.existsSync(tmp))fs.unlinkSync(tmp);}
  }};
}
