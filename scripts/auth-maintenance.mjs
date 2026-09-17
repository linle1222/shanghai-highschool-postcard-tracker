import fs from 'node:fs';
import path from 'node:path';
import {AuthStorage} from '../lib/auth/storage.mjs';

let storage;
try{
  const args=process.argv.slice(2),file=path.resolve(process.env.AUTH_DB_PATH||'data/auth.sqlite');
  if(!fs.existsSync(file))throw Error('Database does not exist');
  if(!(args.length===3&&args[0]==='backup'&&args[1]==='--output')&&!(args.length===1&&args[0]==='revoke-all-sessions'))throw Error('Invalid arguments');
  storage=new AuthStorage(file);
  if(args[0]==='backup')console.log(`备份已创建：${await storage.backupTo(args[2])}`);
  else console.log(`已撤销 ${storage.revokeAllSessions(Date.now())} 个 Session；未改变账号密码和物流数据。`);
}catch(error){console.error(error.status?error.message:'维护失败。检查数据库、目标目录权限及参数；backup --output <新路径> 或 revoke-all-sessions。');process.exitCode=1;}
finally{storage?.close();}
