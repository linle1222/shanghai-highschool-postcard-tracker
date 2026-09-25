import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {AuthStorage} from '../../lib/auth/storage.mjs';
import {seed,publicState} from '../../lib/engine.mjs';
import {Coordinator} from '../../lib/operations/coordinator.mjs';
import {evaluatePlan,hash} from '../../lib/operations/plan.mjs';

export function fixture(t,options={}){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'shhs-c1-')),file=path.join(dir,'state.json'),database=path.join(dir,'auth.sqlite');
  const s=seed();s.schools.forEach((x,i)=>x.name=`Synthetic ${i}`);options.prepare?.(s);fs.writeFileSync(file,JSON.stringify(s));
  const auth=new AuthStorage(database),account={id:randomUUID(),role:'school',school_id:'yg'},admin={id:randomUUID(),role:'organizer_admin',school_id:null};
  for(const a of [account,admin])auth.createAccount({id:a.id,username:a.id,password_hash:'unusable synthetic fixture hash',school_id:a.school_id,role:a.role,created_at:Date.now()});auth.close();
  const c=new Coordinator({file,database,concurrency:'full',...options});
  t.after(async()=>{await c.close();assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));fs.rmSync(dir,{recursive:true,force:true});});
  return {dir,file,database,c,account,admin};
}
export const plan=(command,type='route',businessSchool)=>({reason:'Synthetic operation reason',evidence:'Synthetic verified handover',items:[{type,...(businessSchool?{businessSchool}:{}),command:{cycle:'2026',...command}}]});
export async function commit(f,p,a=f.account){const token=f.c.preview(p,a,'session');return f.c.commit({...token,plan:p,confirmed:true},()=>a,'session');}
