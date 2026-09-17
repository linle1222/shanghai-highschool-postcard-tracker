// Standalone Phase A server. Does not import the logistics engine or mount its endpoints.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {AuthStorage} from '../lib/auth/storage.mjs';
import {createPasswordHasher} from '../lib/auth/passwords.mjs';
import {AuthService} from '../lib/auth/service.mjs';
import {authConfig} from '../lib/auth/config.mjs';
import {createAuthHandler} from '../lib/auth/http.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
let storage;
try{
  const config=authConfig();
  const html=fs.readFileSync(path.join(root,'dist/auth.html'),'utf8');
  storage=new AuthStorage(config.databasePath);
  const schools=()=>JSON.parse(fs.readFileSync(path.join(root,'data/state.json'),'utf8')).schools.map(s=>({id:s.id,name:s.name}));
  const service=new AuthService(storage,await createPasswordHasher(),{schools,sessionMs:config.sessionMs});
  const handler=createAuthHandler(service,config,{renderPage:()=>html,serveAsset:pathname=>{
    const file=path.join(root,'dist/assets',path.basename(pathname));return fs.existsSync(file)?fs.readFileSync(file):null;
  },onInternalError:()=>console.error('AUTH_INTERNAL_ERROR (no request body logged)')});
  const server=http.createServer(handler);server.requestTimeout=15000;server.headersTimeout=10000;server.maxHeadersCount=64;
  server.listen(config.port,'127.0.0.1',()=>console.log(`Phase A auth-only server: ${config.origin}/login (logistics not connected)`));
  server.on('error',()=>{console.error('认证服务无法监听，请检查端口');storage.close();process.exitCode=1;});
  const stop=()=>server.close(()=>{storage.close();process.exit(0);});
  process.once('SIGINT',stop);process.once('SIGTERM',stop);
}catch{
  storage?.close();console.error('认证服务启动失败。请检查 PUBLIC_ORIGIN、代理配置、私有数据库目录及 dist/auth.html；没有创建默认账号。');process.exitCode=1;
}
