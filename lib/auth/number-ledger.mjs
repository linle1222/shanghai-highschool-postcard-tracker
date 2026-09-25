import fs from 'node:fs';
import path from 'node:path';
import {hash} from '../operations/plan.mjs';
import {syncDirectory} from '../operations/writer-lock.mjs';

// An append-only burn record survives restoring an older auth backup. Never
// restore an older ledger over this file. Missing/truncated evidence fails shut.
const ledgerPath=file=>file+'.number-ledger';
export function readNumberLedger(file){
  const target=ledgerPath(file);if(fs.lstatSync(target).isSymbolicLink())throw Error('Invalid number ledger path');
  const raw=fs.readFileSync(target,'utf8');if(!raw.endsWith('\n'))throw Error('Partial number ledger; manual verification required');
  let previous=null,high=-1,realm=null;const entries=[];
  for(const line of raw.trimEnd().split('\n')){
    const row=JSON.parse(line),{digest,...value}=row;
    if(digest!==hash(value)||row.previous!==previous||row.file!==file||!Number.isSafeInteger(row.high)||row.high<high)throw Error('Invalid number ledger chain');
    if(!entries.length){if(row.kind!=='initialize')throw Error('Missing number ledger anchor');realm=row.realm;}
    else if(row.kind!=='reservation'||row.realm!==realm||row.high<=high)throw Error('Invalid number ledger reservation');
    previous=digest;high=row.high;entries.push(row);
  }
  return {entries,high,realm,digest:previous};
}
function append(file,value,flags='a'){
  const fd=fs.openSync(ledgerPath(file),flags,0o600);
  try{fs.writeSync(fd,JSON.stringify({...value,digest:hash(value)})+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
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
