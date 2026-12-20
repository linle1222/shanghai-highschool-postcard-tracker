// Runs before dependencies exist: deliberately accepts only the reviewed policy
// grammar, not arbitrary YAML features, aliases or broad package matchers.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
export function assertBuildPolicy(policy,lock){
 const lines=policy.replaceAll('\r\n','\n').split('\n').filter(line=>line.trim()&&!line.trimStart().startsWith('#'));
 if(JSON.stringify(lines)!==JSON.stringify(['strictDepBuilds: true','allowBuilds:','  esbuild@0.25.12: true']))throw Error('BUILD_POLICY_REJECTED: only reviewed esbuild@0.25.12:true with strictDepBuilds:true is permitted');
 const locked=lock.replaceAll('\r\n','\n'),versions=[...locked.matchAll(/^  esbuild@([^:]+):$/gm)].map(m=>m[1]);
 if(versions.length!==2||versions.some(v=>v!=='0.25.12')||!locked.includes('  vite@6.4.6:\n    dependencies:\n      esbuild: 0.25.12\n')||!locked.includes('  esbuild@0.25.12:\n    resolution: {integrity: sha512-bbPBYYrtZbkt6Os6FiTLCTFxvq4tt3JKall1vRwshA3fdVztsLAatFaZobhkBC8/BrPetoa0oksYoKXoG4ryJg==}'))throw Error('BUILD_POLICY_LOCK_MISMATCH: dependency version/source requires a new review');
 return {strictDepBuilds:true,approved:['esbuild@0.25.12']};
}
export function checkBuildPolicy(root){return assertBuildPolicy(fs.readFileSync(path.join(root,'pnpm-workspace.yaml'),'utf8'),fs.readFileSync(path.join(root,'pnpm-lock.yaml'),'utf8'));}
export function checkInstalledEsbuild(root){const require=createRequire(path.join(path.resolve(root),'package.json')),viteRequire=createRequire(require.resolve('vite')),esbuild=viteRequire('esbuild');if(esbuild.version!=='0.25.12')throw Error('Unexpected installed esbuild version');esbuild.transformSync('const reviewed: number = 1',{loader:'ts'});return {version:esbuild.version,nativeTransform:true};}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){try{const root=process.argv[2]||process.cwd();if(process.argv.length>4||process.argv[3]&&process.argv[3]!=='--installed')throw Error('Invalid policy check arguments');console.log(JSON.stringify({...checkBuildPolicy(root),...(process.argv[3]?{installed:checkInstalledEsbuild(root)}:{})}));}catch(e){console.error(e.message);process.exitCode=1;}}
