import fs from 'node:fs';
import path from 'node:path';
import {hash} from '../operations/plan.mjs';
import {syncDirectory} from '../operations/writer-lock.mjs';

// An append-only burn record survives restoring an older auth backup. Never
// restore an older ledger over this file. Missing/truncated evidence fails shut.
const ledgerPath=file=>file+'.number-ledger';
export function readNumberLedger(file){
  const target=ledgerPath(file);if(fs.lstatSync(target).isSymbolicLink())throw Error('Invalid number ledger path');
  return parseNumberLedger(fs.readFileSync(target,'utf8'),file);
}
// Backup verification uses the original canonical path without rewriting evidence.
export function parseNumberLedger(raw,file){
  if(!raw.endsWith('\n'))throw Error('Partial number ledger; manual verification required');
  let previous=null,high=-1,realm=null;const entries=[];
  for(const line of raw.trimEnd().split('\n')){
    const row=JSON.parse(line),{digest,...value}=row;
    if(digest!==hash(value)||row.previous!==previous||row.file!==file||!Number.isSafeInteger(row.high)||row.high<high)throw Error('Invalid number ledger chain');
    if(!entries.length){if(row.kind!=='initialize')throw Error('Missing number ledger anchor');realm=row.realm;}
    else if(row.realm!==realm||!(row.kind==='reservation'&&row.high>high||row.kind==='compound-lifecycle'&&row.high===high&&Array.isArray(row.heads)))throw Error('Invalid number ledger reservation');
    if(row.kind==='compound-lifecycle'&&(!Array.isArray(row.heads)||row.head!==hash(row.heads)||row.heads.some((pair,i)=>!Array.isArray(pair)||pair.length!==2||pair.some(v=>typeof v!=='string')||i>0&&row.heads[i-1][0]>=pair[0])))throw Error('Invalid compound lifecycle witness');
    previous=digest;high=row.high;entries.push(row);
  }
  return {entries,high,realm,digest:previous};
}
function append(file,value,flags='a'){
  const fd=fs.openSync(ledgerPath(file),flags,0o600);
  try{const bytes=Buffer.from(JSON.stringify({...value,digest:hash(value)})+'\n','utf8');
    if(fs.writeSync(fd,bytes,0,bytes.length,null)!==bytes.length)throw Error('Short number ledger write; preserve evidence and stop writes');
    fs.fsyncSync(fd);
  }finally{fs.closeSync(fd);}
  syncDirectory(path.dirname(file));
}
export function initializeNumberLedger(file,control,allowCreate){
  if(!fs.existsSync(ledgerPath(file))){if(!allowCreate)throw Error('Number ledger missing; refusing potential number reuse');append(file,{kind:'initialize',file,realm:control.realm,high:control.high_water,previous:null},'wx');}
  const witness=readNumberLedger(file);
  if(witness.realm!==control.realm||witness.high!==control.high_water)throw Error('Number ledger/database mismatch; offline verification required');
}
export function appendNumberReservation(file,control,record,previousHigh){
  const witness=readNumberLedger(file);if(witness.realm!==control.realm||witness.high!==previousHigh)throw Error('Number ledger/database mismatch');
  append(file,{kind:'reservation',file,realm:control.realm,high:control.high_water,previous:witness.digest,record});
}

// Schema-4 lifecycle witness shares the existing append-only ledger. It allocates
// no number. A previously acknowledged terminal state must not revive after an
// older SQLite backup is restored with the current ledger.
export function verifyCompoundWitness(witness,summary,containsTransition){
  const rows=witness.entries.filter(row=>row.kind==='compound-lifecycle'),last=rows.at(-1);
  if(containsTransition&&rows.some(row=>row.heads.some(([id,digest])=>!containsTransition(id,digest))))throw Error('Compound lifecycle rollback; preserve current ledger and require recovery');
  if(!last&&!summary.heads.length)return;
  if(!last||last.head!==summary.head||hash(last.heads)!==hash(summary.heads))throw Error('Compound lifecycle witness missing or inconsistent; preserve evidence and stop writes');
}
export function verifyCompoundLifecycle(file,summary,containsTransition){
  verifyCompoundWitness(readNumberLedger(file),summary,containsTransition);
}
// Only a new transition made by the owning transaction may be appended. Both
// the pre-transaction summary and this unchanged durable baseline are required.
// This is never a startup checkpoint or a repair of missing historical evidence.
export function appendCompoundLifecycle(file,before,after,containsTransition){
  const witness=readNumberLedger(file);
  verifyCompoundWitness(witness,before,containsTransition);
  if(after.head===before.head)return;
  append(file,{kind:'compound-lifecycle',file,realm:witness.realm,high:witness.high,previous:witness.digest,head:after.head,heads:after.heads});
}
