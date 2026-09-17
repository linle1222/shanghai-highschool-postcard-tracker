// Compatibility probe only. No application imports, dependency installation or real data access.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';

const args=process.argv.slice(2);
const driver=args.length===0?'node:sqlite':args.length===2&&args[0]==='--driver'?args[1]:null;
if(!['node:sqlite','better-sqlite3'].includes(driver)){
  console.error('Usage: node scripts/check-auth-runtime.mjs [--driver node:sqlite|better-sqlite3]');
  process.exit(2);
}
const pnpm=spawnSync(process.platform==='win32'?'cmd.exe':'pnpm',process.platform==='win32'?['/d','/s','/c','pnpm --version']:['--version'],{
  encoding:'utf8',timeout:15000,windowsHide:true
});
let distribution=null;
if(process.platform==='linux'){
  try{distribution=fs.readFileSync('/etc/os-release','utf8').match(/^ID=(.*)$/m)?.[1]?.replaceAll('"','')||null;}catch{}
}
const pnpmVersion=pnpm.status===0?pnpm.stdout.trim():null;
const result={
  node:process.version,platform:process.platform,architecture:process.arch,distribution,
  pnpm:pnpmVersion,driver,
  requestedProductionEnvironment:process.version==='v22.23.2'&&process.platform==='linux'&&distribution==='ubuntu'&&!!pnpmVersion,
  additionalPackageRequired:driver!=='node:sqlite',
  databaseChecksPassed:false,checks:[],
  applicationDataAccessed:false,dependenciesInstalled:false
};
let temp=null,db=null,second=null;
try{
  const Driver=driver==='node:sqlite'?(await import('node:sqlite')).DatabaseSync:(await import('better-sqlite3')).default;
  temp=fs.mkdtempSync(path.join(os.tmpdir(),'shhspost-auth-probe-'));
  const file=path.join(temp,'probe.sqlite');
  const open=()=>driver==='node:sqlite'?new Driver(file,{allowExtension:false}):new Driver(file);
  db=open();
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 1000; PRAGMA journal_mode = WAL;');
  result.sqlite=db.prepare('SELECT sqlite_version() AS version').get().version;
  assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode,'wal');
  db.exec(`CREATE TABLE probe_accounts (id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL) STRICT;
    CREATE TABLE probe_sessions (id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES probe_accounts(id)) STRICT;`);
  const insert=db.prepare('INSERT INTO probe_accounts(id,username) VALUES (?,?)');
  insert.run('probe-account','probe-user');
  assert.equal(db.prepare('SELECT username FROM probe_accounts WHERE id=?').get('probe-account').username,'probe-user');
  result.checks.push('file database, WAL, STRICT tables, prepared statements');
  assert.throws(()=>insert.run('probe-duplicate','probe-user'));
  assert.throws(()=>db.prepare('INSERT INTO probe_sessions VALUES (?,?)').run('probe-session','missing-account'));
  result.checks.push('unique and foreign-key constraints');
  db.exec('BEGIN IMMEDIATE');
  insert.run('rolled-back','rollback-user');
  db.exec('ROLLBACK');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM probe_accounts').get().n,1);
  db.exec('BEGIN IMMEDIATE');
  db.prepare('INSERT INTO probe_sessions VALUES (?,?)').run('probe-session','probe-account');
  db.exec('COMMIT');
  result.checks.push('transaction commit and rollback');
  second=open();
  assert.equal(second.prepare('SELECT COUNT(*) AS n FROM probe_sessions').get().n,1);
  second.close();second=null;
  db.close();db=null;db=open();
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM probe_accounts').get().n,1);
  result.checks.push('second connection and persistence after reopen');
  result.databaseChecksPassed=true;
  result.note=result.requestedProductionEnvironment
    ?'Requested Ubuntu / Node 22.23.2 / pnpm runtime verified for this candidate; not a production security audit.'
    :'Candidate works here, but this run does NOT verify the requested production environment.';
}catch(error){
  result.error=error.code||error.name||'PROBE_FAILED';
  result.note='Candidate compatibility probe failed. No application data was accessed.';
  process.exitCode=1;
}finally{
  second?.close();db?.close();
  if(temp){
    // Delete only the exact mkdtemp directory, never a user path or broad temp root.
    const target=path.resolve(temp),root=path.resolve(os.tmpdir());
    if(path.dirname(target)!==root||!path.basename(target).startsWith('shhspost-auth-probe-'))throw Error('Unsafe probe cleanup path');
    fs.rmSync(target,{recursive:true,force:true});
    result.temporaryDatabaseRemoved=true;
  }
}
if(!pnpmVersion){result.note+=' pnpm could not be verified.';process.exitCode=1;}
console.log(JSON.stringify(result,null,2));
