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

const root=fileURLToPath(new URL('./',import.meta.url));
let storage,coordinator;
try{
  const config=applicationConfig();loadStore(config.statePath); // Existing structure validation only.
  const page=fs.readFileSync(path.join(root,'dist/index.html'),'utf8'),auth=fs.readFileSync(path.join(root,'dist/auth.html'),'utf8');
  storage=new AuthStorage(config.databasePath,{existingOnly:true});
  coordinator=new Coordinator({file:config.statePath,database:config.databasePath,readOnly:config.readOnly,concurrency:config.concurrency});
  const service=new AuthService(storage,await createPasswordHasher(),{schools:()=>coordinator.get().schools.map(s=>({id:s.id,name:s.name})),sessionMs:config.sessionMs});
  const handler=createApplication({service,config,coordinator,renderPage:()=>page,renderAuth:()=>auth,serveAsset:p=>{
    const file=path.join(root,'dist/assets',path.basename(p));return fs.existsSync(file)?fs.readFileSync(file):null;
  },onInternalError:()=>console.error('B2_INTERNAL_ERROR (request content not logged)')});
  const server=http.createServer(handler);server.requestTimeout=15000;server.headersTimeout=10000;server.maxHeadersCount=64;
  server.listen(config.port,'127.0.0.1',()=>console.log(`SHHS Post B2: ${config.origin} (not a deployment approval)`));
  server.on('error',async()=>{await coordinator.close();storage.close();process.exitCode=1;console.error('B2 无法监听');});
  const stop=()=>server.close(async()=>{await coordinator.close();storage.close();process.exit(0);});process.once('SIGINT',stop);process.once('SIGTERM',stop);
}catch{await coordinator?.close();storage?.close();console.error('B2 启动失败：检查来源、单写者占用、既有数据/认证库及构建；不自动初始化、抢占锁或回退 Demo。');process.exitCode=1;}
