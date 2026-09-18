// Run from an extracted source-only bundle; never from an online deployment.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
const bundle=fileURLToPath(new URL('../',import.meta.url));
let scratch,child,interrupted=false;
const allowed=p=>/^(lib|src|tests)\/[A-Za-z0-9_./-]+\.(mjs|jsx|css)$/.test(p)||['package.json','pnpm-lock.yaml','pnpm-workspace.yaml','index.html','auth.html','vite.config.mjs','scripts/serve-auth.mjs','scripts/pack-auth-acceptance.mjs','scripts/accept-auth-node22.mjs','scripts/smoke-auth-isolated.mjs','docs/auth-node22-acceptance.md'].includes(p);
function run(command,args,cwd,env,timeout=600000){
  return new Promise((resolve,reject)=>{
    if(interrupted)return reject(Error('Interrupted'));
    console.log('\nRUN:',command,...args);
    child=spawn(command,args,{cwd,env,stdio:'inherit',detached:true});const current=child;
    let timedOut=false;
    const timer=setTimeout(()=>{timedOut=true;try{process.kill(-current.pid,'SIGTERM');}catch{}},timeout);
    const hard=setTimeout(()=>{try{process.kill(-current.pid,'SIGKILL');}catch{}},timeout+5000);
    current.once('error',e=>{clearTimeout(timer);clearTimeout(hard);child=null;reject(e);});
    current.once('exit',(code,signal)=>{clearTimeout(timer);clearTimeout(hard);child=null;code===0&&!timedOut&&!interrupted?resolve():reject(Error(`${command} failed: exit=${code}, signal=${signal}, timeout=${timedOut}`));});
  });
}
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{interrupted=true;if(child?.pid){const pid=child.pid;try{process.kill(-pid,'SIGTERM');}catch{}const timer=setTimeout(()=>{if(child?.pid===pid){try{process.kill(-pid,'SIGKILL');}catch{}}},5000);timer.unref();}});
try{
  if(process.platform!=='linux'||process.version!=='v22.23.2')throw Error('Acceptance requires Linux + Node v22.23.2; no automatic runtime changes');
  if(process.getuid?.()===0)throw Error('Run as an unprivileged user, not root');
  const release=fs.readFileSync('/etc/os-release','utf8');if(!/^ID=ubuntu$/m.test(release))throw Error('Expected Ubuntu');
  console.log('Node:',process.version,'Platform:',process.platform,process.arch);
  console.log(release.split('\n').find(x=>x.startsWith('PRETTY_NAME=')));
  const manifest=JSON.parse(fs.readFileSync(path.join(bundle,'acceptance-manifest.json'),'utf8'));
  if(manifest.baseCommit!=='64f36f3936b8d8084df276404fced15a6be5090c')throw Error('Unexpected baseline commit');
  const entries=Object.entries(manifest.files);
  if(!entries.length||fs.existsSync(path.join(bundle,'data'))||fs.existsSync(path.join(bundle,'.env')))throw Error('Not a source-only acceptance bundle');
  for(const [name,hash] of entries){
    if(!allowed(name)||name.split('/').includes('..')||!fs.lstatSync(path.join(bundle,name)).isFile())throw Error('Invalid manifest path: '+name);
    const real=fs.realpathSync(path.join(bundle,name));if(!real.startsWith(fs.realpathSync(bundle)+path.sep))throw Error('Path escaped bundle');
    if(createHash('sha256').update(fs.readFileSync(real)).digest('hex')!==hash)throw Error('Source hash mismatch: '+name);
  }
  scratch=fs.mkdtempSync('/tmp/shhs-auth-accept-');fs.chmodSync(scratch,0o700);
  console.log('Temporary run directory:',scratch);
  const app=path.join(scratch,'app');fs.mkdirSync(app);
  for(const [name] of entries){const target=path.join(app,name);fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(path.join(bundle,name),target);}
  for(const name of ['home','tmp','config','cache','auth'])fs.mkdirSync(path.join(scratch,name),{mode:0o700});
  // Whitelist rather than inherit production AUTH_*, NODE_OPTIONS, proxies, or package config.
  const env={PATH:process.env.PATH,TMPDIR:path.join(scratch,'tmp'),XDG_CONFIG_HOME:path.join(scratch,'config'),XDG_CACHE_HOME:path.join(scratch,'cache'),XDG_DATA_HOME:path.join(scratch,'home'),CI:'true',LANG:'C.UTF-8',NODE_ENV:'development',AUTH_DB_PATH:path.join(scratch,'auth','unused.sqlite'),npm_config_userconfig:path.join(scratch,'empty.npmrc'),npm_config_globalconfig:path.join(scratch,'empty-global.npmrc'),pnpm_config_verify_deps_before_run:'warn'};
  fs.writeFileSync(env.npm_config_userconfig,'');fs.writeFileSync(env.npm_config_globalconfig,'');
  await run('pnpm',['--version'],app,env);
  await run('pnpm',['install','--frozen-lockfile','--ignore-scripts','--store-dir',path.join(scratch,'store')],app,env);
  await run(process.execPath,['--test','tests/auth.test.mjs'],app,env);
  const original=fs.readdirSync(path.join(app,'tests')).filter(n=>n.endsWith('.test.mjs')&&n!=='auth.test.mjs').map(n=>'tests/'+n);
  if(original.length!==7)throw Error('Expected seven unchanged original test files');
  await run(process.execPath,['--test',...original],app,env);
  await run('pnpm',['build'],app,env);
  await run(process.execPath,['scripts/smoke-auth-isolated.mjs'],app,{...env,SHHS_ACCEPTANCE_ROOT:scratch},120000);
  console.log('\nCHECKS PASSED: auth tests, original tests, build, isolated smoke; base='+manifest.baseCommit);
}catch(e){console.error('\nACCEPTANCE FAILED:',e.message);process.exitCode=1;}
finally{
  if(scratch){
    try{
      if(path.dirname(scratch)!=='/tmp'||!path.basename(scratch).startsWith('shhs-auth-accept-')||fs.lstatSync(scratch).isSymbolicLink())throw Error('Cleanup path validation failed');
      fs.rmSync(scratch,{recursive:true,force:true});console.log('CLEANUP PASSED: only this run’s temporary directory removed');
    }catch(e){console.error('CLEANUP FAILED:',e.message,'Directory:',scratch);process.exitCode=1;}
  }
  if(interrupted)process.exitCode=1;
  if(!process.exitCode)console.log('ACCEPTANCE PASS — STOP. Phase B has not started.');
}
