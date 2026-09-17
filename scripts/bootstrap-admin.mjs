import path from 'node:path';
import {AuthStorage} from '../lib/auth/storage.mjs';
import {createPasswordHasher} from '../lib/auth/passwords.mjs';
import {AuthService} from '../lib/auth/service.mjs';

let storage;
try{
  const args=process.argv.slice(2);
  if(args.length!==2||args[0]!=='--username')throw Error('Usage: node scripts/bootstrap-admin.mjs --username organizer-admin');
  storage=new AuthStorage(path.resolve(process.env.AUTH_DB_PATH||'data/auth.sqlite'));
  const result=await new AuthService(storage,await createPasswordHasher()).bootstrap(args[1]);
  console.log(`账号：${result.account.username}\n临时密码（仅显示本次）：${result.temporary_password}\n请立即安全保管。不要保存到部署日志或提交 Git。首次登录必须改密。`);
}catch(error){console.error(error.status?error.message:'初始化失败，请检查参数及私有认证数据库目录；未输出密码。');process.exitCode=1;}
finally{storage?.close();}
