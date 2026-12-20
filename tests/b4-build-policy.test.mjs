import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {assertBuildPolicy,checkBuildPolicy} from '../scripts/b4/build-policy.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),policy=fs.readFileSync(path.join(root,'pnpm-workspace.yaml'),'utf8'),lock=fs.readFileSync(path.join(root,'pnpm-lock.yaml'),'utf8');
test('B4 exact build allowlist matches locked Vite/esbuild source without changing lockfile',()=>{
 assert.deepEqual(checkBuildPolicy(root),{strictDepBuilds:true,approved:['esbuild@0.25.12']});
 assert.doesNotMatch(policy,/set this|dangerouslyAllow|onlyBuiltDependencies/);
});
test('B4 build policy refuses placeholders, strings, wildcard/extra approvals and disabled checks',()=>{
 for(const bad of [policy.replace('esbuild@0.25.12: true','esbuild: set this to true or false'),policy.replace('esbuild@0.25.12: true','esbuild@0.25.12: "true"'),policy.replace('esbuild@0.25.12','esbuild'),policy.replace('esbuild@0.25.12','*'),policy+'  unknown: true\n',policy+'dangerouslyAllowAllBuilds: true\n',policy.replace('strictDepBuilds: true','strictDepBuilds: false'),policy+'ignoreScripts: true\n'])assert.throws(()=>assertBuildPolicy(bad,lock),/BUILD_POLICY_REJECTED/);
});
test('B4 approval does not silently extend to another esbuild version or artifact integrity',()=>{
 assert.throws(()=>assertBuildPolicy(policy,lock.replaceAll('0.25.12','0.25.13')),/LOCK_MISMATCH/);
 assert.throws(()=>assertBuildPolicy(policy,lock.replace('sha512-bbPBYYrt','sha512-unknown')),/LOCK_MISMATCH/);
});
test('B4 pre-install CLI exits nonzero on invalid policy without invoking installation',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'shhs-b4-policy-'));
 try{fs.writeFileSync(path.join(dir,'pnpm-workspace.yaml'),'allowBuilds:\n  esbuild: set this to true or false\n');fs.writeFileSync(path.join(dir,'pnpm-lock.yaml'),lock);
  const result=spawnSync(process.execPath,[path.join(root,'scripts/b4/build-policy.mjs'),dir],{encoding:'utf8',windowsHide:true});assert.equal(result.status,1);assert.match(result.stderr,/BUILD_POLICY_REJECTED/);assert.equal(fs.existsSync(path.join(dir,'node_modules')),false);
 }finally{assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));fs.rmSync(dir,{recursive:true,force:true});}
});
