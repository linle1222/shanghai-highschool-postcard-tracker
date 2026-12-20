import {AuthStorage} from '../lib/auth/storage.mjs';
import {createPasswordHasher} from '../lib/auth/passwords.mjs';
import {createAdditionalAdmin} from '../lib/auth/additional-admin.mjs';
let storage;
try{
 const a=process.argv.slice(2);
 if(a.length!==4||a[0]!=='--username'||a[2]!=='--confirm'||a[3]!=='CREATE_ORGANIZER_ADMIN'||!process.env.AUTH_DB_PATH||!process.stdout.isTTY)throw Error('EXPLICIT_PRIVATE_DB_AND_INTERACTIVE_CONFIRMATION_REQUIRED');
 storage=new AuthStorage(process.env.AUTH_DB_PATH,{existingOnly:true});
 const result=await createAdditionalAdmin(storage,await createPasswordHasher(),a[1]);
 console.log(`账号：${result.username}\n临时密码（仅显示本次）：${result.temporary_password}\n请安全交付，首次登录必须修改。不要保存到日志。`);
}catch{console.error('管理员创建失败：检查私有库、用户名、已有管理员和确认参数；未输出密码。');process.exitCode=1;}finally{storage?.close();}
