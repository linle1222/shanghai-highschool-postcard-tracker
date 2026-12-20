import fs from 'node:fs';
import {AuxiliaryStorage} from '../lib/auth/auxiliary-storage.mjs';
import {normalizeUsername} from '../lib/auth/service.mjs';
let storage;
try{
 const args=process.argv.slice(2),username=normalizeUsername(args[0]),file=process.env.AUTH_DB_PATH;
 if(args.length!==1||!username||!file||!fs.existsSync(file)||fs.lstatSync(file).isSymbolicLink())throw Error('INVALID_OWNER_CONFIGURATION');
 storage=new AuxiliaryStorage(file);console.log(JSON.stringify(storage.setOwner(username)));
}catch{console.error('反馈负责人配置失败：请确认私有认证库及已启用的管理员账号。');process.exitCode=1;}finally{storage?.close();}
