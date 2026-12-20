import fs from 'node:fs';
import path from 'node:path';
import {OperationStorage} from '../auth/operation-storage.mjs';
import {assertStopped,syncDirectory} from './writer-lock.mjs';
import {hash} from './plan.mjs';

export function recoverOffline({file,database,operator,reason,confirmStopped=false}){
  if(!confirmStopped||!operator||!reason)throw Error('Explicit stopped-process confirmation, operator and reason required');
  const actual=fs.realpathSync(file),dir=actual+'.writer-lock',ownerPath=path.join(dir,'owner.json');
  const owner=JSON.parse(fs.readFileSync(ownerPath,'utf8'));assertStopped(owner);
  if(owner.file!==actual)throw Error('Claim path mismatch');
  const guard=actual+'.recovery-lock';fs.mkdirSync(guard,{mode:0o700});let journal;
  try{
    assertStopped(owner);if(JSON.parse(fs.readFileSync(ownerPath,'utf8')).nonce!==owner.nonce)throw Error('Writer claim changed');
    journal=new OperationStorage(database,{c1:'auto'});const c=journal.control();if(!c||c.state_path!==actual)throw Error('Journal/file pairing mismatch');
    const digest=hash(fs.readFileSync(actual));journal.bytes(c.head);let outcome='verified-head';
    if(c.pending){
      const op=journal.get(c.pending);if(!op||op.base_sequence!==c.sequence||op.before_hash!==c.head)throw Error('Broken pending chain');
      journal.bytes(op.before_hash);journal.bytes(op.after_hash);
      if(digest===op.after_hash){journal.finish(op.id,{operator,reason});outcome='finalized-existing-commit';}
      else if(digest===op.before_hash){journal.finish(op.id,{cancel:true,operator,reason});outcome='cancelled-unapplied-plan';}
      else throw Error('Unknown JSON bytes; evidence preserved, no replay or overwrite');
    }else if(digest!==c.head)throw Error('JSON does not match journal head');
    if(journal.displayControl().checked_head!==journal.control().head)throw Error('Display/logistics evidence pairing mismatch; preserve claim');
    journal.recoverAllocator();
    journal.compoundRecover(digest,{operator,reason,now:Date.now()});
    journal.recoveryRecord(operator,outcome,reason,digest);
    fs.unlinkSync(ownerPath);fs.rmdirSync(dir);syncDirectory(path.dirname(dir));return {outcome};
  }catch(e){try{journal?.compoundUncertain('offline-recovery-evidence-insufficient');}catch{}throw e;
  }finally{journal?.close();fs.rmdirSync(guard);}
}
