import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {AuthStorage} from './lib/auth/storage.mjs';
import {AuthService} from './lib/auth/service.mjs';
import {createPasswordHasher} from './lib/auth/passwords.mjs';
import {createApplication} from './lib/web/application.mjs';
import {applicationConfig,loadStore} from './lib/web/runtime.mjs';
import {Coordinator} from './lib/operations/coordinator.mjs';
import {AuxiliaryStorage} from './lib/auth/auxiliary-storage.mjs';

const root=fileURLToPath(new URL('./',import.meta.url));
let storage,coordinator,auxiliary,server,startupStage='configuration',fatalPromise;
function fatalStartup(error,stage){
  if(fatalPromise)return fatalPromise;
  fatalPromise=(async()=>{
    process.exitCode=1;
    // Do not log paths, credentials, request content or raw exception messages.
    const code=/^[A-Z][A-Z0-9_]{0,39}$/.test(error?.code||'')?error.code:'STARTUP_ERROR';
    const log=message=>{try{fs.writeSync(2,message+'\n');}catch{}};
    log(`B2 启动失败：检查来源、单写者占用、既有数据/认证库及构建；不自动初始化、抢占锁或回退 Demo。 [B2_STARTUP_FATAL stage=${stage} code=${code}]`);
    // exitCode alone waits for every handle, including a supervisor's IPC channel.
    // Keep uncertain coordinator claims as-is; only its existing close() decides release.
    const deadline=setTimeout(()=>{log('B2_FATAL_CLEANUP_TIMEOUT');process.exit(1);},3000);
    try{
      const results=await Promise.allSettled([
        (async()=>{if(server){const closed=new Promise(resolve=>server.close(resolve));server.closeAllConnections();await closed;}})(),
        Promise.resolve().then(()=>coordinator?.close()),
        Promise.resolve().then(()=>storage?.close()),
        Promise.resolve().then(()=>auxiliary?.close())
      ]);
      if(results.some(r=>r.status==='rejected'))log('B2_FATAL_CLEANUP_INCOMPLETE');
    }finally{clearTimeout(deadline);process.exit(1);}
  })();
  return fatalPromise;
}
try{
  const config=applicationConfig();loadStore(config.statePath); // Existing structure validation only.
  startupStage='assets';
  const page=fs.readFileSync(path.join(root,'dist/index.html'),'utf8'),auth=fs.readFileSync(path.join(root,'dist/auth.html'),'utf8');
  startupStage='auth-storage';
  storage=new AuthStorage(config.databasePath,{existingOnly:true});
  startupStage='coordinator';
  coordinator=new Coordinator({file:config.statePath,database:config.databasePath,readOnly:config.readOnly,concurrency:config.concurrency});
  startupStage='application';
  auxiliary=new AuxiliaryStorage(config.databasePath,{readOnly:config.readOnly});
  const service=new AuthService(storage,await createPasswordHasher(),{schools:()=>coordinator.get().schools.map(s=>({id:s.id,name:s.name})),sessionMs:config.sessionMs});
  const handler=createApplication({service,config,coordinator,auxiliary,renderPage:()=>page,renderAuth:()=>auth,serveAsset:p=>{
    const file=path.join(root,'dist/assets',path.basename(p));return fs.existsSync(file)?fs.readFileSync(file):null;
  },onInternalError:()=>console.error('B2_INTERNAL_ERROR (request content not logged)')});
  server=http.createServer(handler);server.requestTimeout=15000;server.headersTimeout=10000;server.maxHeadersCount=64;
  server.once('error',error=>{void fatalStartup(error,'listen');});
  startupStage='listen';
  server.listen(config.port,'127.0.0.1',()=>{if(!fatalPromise)console.log(`SHHS Post B2: ${config.origin} (not a deployment approval)`);});
  const stop=()=>{if(fatalPromise)return;server.close(async()=>{await coordinator.close();auxiliary.close();storage.close();if(!fatalPromise)process.exit(0);});};process.once('SIGINT',stop);process.once('SIGTERM',stop);
}catch(error){await fatalStartup(error,startupStage);}
