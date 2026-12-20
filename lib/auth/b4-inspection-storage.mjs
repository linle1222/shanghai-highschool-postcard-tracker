// B4 offline inspection: never invokes schema initialization or migration.
import {DatabaseSync,backup} from 'node:sqlite';
import fs from 'node:fs';
import {verifyCompound} from './compound-storage.mjs';
import {verifyCompoundWitness} from './number-ledger.mjs';
import {hash} from '../operations/plan.mjs';

// Read-only verification shared by preflight and a backup at its original path.
export function verifyDatabaseCompoundWitness(file,ledger){
 const db=new DatabaseSync(file,{readOnly:true,allowExtension:false});
 try{
  const exists=!!db.prepare("SELECT 1 FROM sqlite_master WHERE name='compound_previews'").get();
  const summary=exists?verifyCompound(db):{heads:[],head:hash([])};
  verifyCompoundWitness(ledger,summary,(id,digest)=>exists&&!!db.prepare('SELECT 1 FROM compound_transitions WHERE preview_id=? AND digest=?').get(id,digest));
 }finally{db.close();}
}
export function inspectDatabase(file){
 if(!fs.existsSync(file)||fs.lstatSync(file).isSymbolicLink())throw Error('Existing regular SQLite file required');
 const db=new DatabaseSync(file,{readOnly:true,allowExtension:false});
 try{
  const exists=name=>!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
  const versions=name=>exists(name)?db.prepare(`SELECT version FROM ${name} ORDER BY version`).all().map(r=>r.version):[];
  return {authSchema:versions('schema_migrations'),operationSchema:versions('operation_schema_migrations'),integrity:db.prepare('PRAGMA integrity_check').all().map(r=>r.integrity_check),foreignKeyViolations:db.prepare('PRAGMA foreign_key_check').all().length,journalMode:db.prepare('PRAGMA journal_mode').get().journal_mode,
   accounts:exists('accounts')?db.prepare('SELECT COUNT(*) AS n FROM accounts').get().n:0,
   operation:exists('operation_control')?db.prepare('SELECT * FROM operation_control WHERE id=1').get()||null:null,
   display:exists('display_control')?db.prepare('SELECT * FROM display_control WHERE id=1').get()||null:null,
   allocator:exists('route_number_control')?db.prepare('SELECT * FROM route_number_control WHERE id=1').get()||null:null,
   reservations:exists('reserved_route_numbers')?db.prepare('SELECT COUNT(*) AS n FROM reserved_route_numbers').get().n:0,
   ...(exists('compound_previews')?{compound:verifyCompound(db)}:{})};
 }finally{db.close();}
}
export async function backupDatabase(source,destination){
 // The caller owns the synthetic directory and has stopped writers.
 const fd=fs.openSync(destination,'wx',0o600);fs.closeSync(fd);
 const db=new DatabaseSync(source,{readOnly:true,allowExtension:false});
 try{await backup(db,destination);}finally{db.close();}
}
