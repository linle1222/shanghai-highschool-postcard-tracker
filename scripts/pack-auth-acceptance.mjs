// Export committed, allowlisted source plus the explicitly approved acceptance overlay.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
const root=fileURLToPath(new URL('../',import.meta.url));
const base='64f36f3936b8d8084df276404fced15a6be5090c';
const overlays=['lib/auth/service.mjs','tests/auth.test.mjs','scripts/pack-auth-acceptance.mjs','scripts/accept-auth-node22.mjs','scripts/smoke-auth-isolated.mjs','docs/auth-node22-acceptance.md'];
const allowed=p=>/^(lib|src|tests)\/[A-Za-z0-9_./-]+\.(mjs|jsx|css)$/.test(p)||['package.json','pnpm-lock.yaml','pnpm-workspace.yaml','index.html','auth.html','vite.config.mjs','scripts/serve-auth.mjs'].includes(p);
const sha=buffer=>createHash('sha256').update(buffer).digest('hex');
function git(args){const r=spawnSync('git',args,{cwd:root,maxBuffer:16*1024*1024});if(r.status!==0)throw Error(`git ${args[0]} failed: ${r.stderr}`);return r.stdout;}
let stage;
try{
  const output=path.resolve(process.argv[2]||'auth-acceptance.tar.gz');
  if(fs.existsSync(output))throw Error('Output already exists; choose a new filename');
  git(['cat-file','-e',base+'^{commit}']);
  const files=git(['ls-tree','-r','--name-only',base]).toString().trim().split('\n').filter(allowed);
  stage=fs.mkdtempSync(path.join(os.tmpdir(),'shhs-auth-package-'));
  const hashes={},sources={};
  for(const name of new Set([...files,...overlays])){
    const overlay=overlays.includes(name);
    if(overlay&&!fs.lstatSync(path.join(root,name)).isFile())throw Error('Overlay must be a regular file: '+name);
    const bytes=overlay?fs.readFileSync(path.join(root,name)):git(['show',`${base}:${name}`]);
    const target=path.join(stage,name);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,bytes);
    hashes[name]=sha(bytes);sources[name]=overlay?'approved-overlay':base;
  }
  fs.writeFileSync(path.join(stage,'acceptance-manifest.json'),JSON.stringify({baseCommit:base,files:hashes,sources},null,2));
  const result=spawnSync('tar',['-czf',output,'-C',stage,'.'],{stdio:'inherit'});
  if(result.status!==0)throw Error('tar packaging failed');
  console.log(JSON.stringify({archive:output,sha256:sha(fs.readFileSync(output)),baseCommit:base,fileCount:Object.keys(hashes).length},null,2));
}catch(e){console.error('PACKAGE FAILED:',e.message);process.exitCode=1;}
finally{if(stage&&path.dirname(stage)===path.resolve(os.tmpdir())&&path.basename(stage).startsWith('shhs-auth-package-'))fs.rmSync(stage,{recursive:true,force:true});}
