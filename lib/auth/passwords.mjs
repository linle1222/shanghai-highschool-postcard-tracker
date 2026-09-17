import {randomBytes,scrypt,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {AuthError,invalid} from './errors.mjs';

const derive=promisify(scrypt);
const parameters={N:131072,r:8,p:1,maxmem:192*1024*1024};
export function validPasswordInput(value){return typeof value==='string'&&value.length>0&&[...value].length<=128&&Buffer.byteLength(value,'utf8')<=512;}
export function validateNewPassword(value){
  if(!validPasswordInput(value)||[...value].length<12)throw invalid('密码须为 12–128 个字符');
}
export const temporaryPassword=()=>randomBytes(24).toString('base64url');

export async function createPasswordHasher(){
  let active=0;
  async function key(password,salt){
    if(active>=2)throw new AuthError(429,'HASH_BUSY','验证请求较多，请稍后重试',2);
    active++;
    try{return await derive(password,salt,64,parameters);}finally{active--;}
  }
  async function hash(password){
    validateNewPassword(password);
    const salt=randomBytes(16),value=await key(password,salt);
    return `scrypt$131072$8$1$${salt.toString('hex')}$${value.toString('hex')}`;
  }
  const dummy=await hash(temporaryPassword());
  async function verify(password,encoded){
    const valid=validPasswordInput(password);
    const recognized=typeof encoded==='string'&&/^scrypt\$131072\$8\$1\$[0-9a-f]{32}\$[0-9a-f]{128}$/.test(encoded);
    const parts=(recognized?encoded:dummy).split('$');
    const value=await key(valid?password:'invalid-password-input',Buffer.from(parts[4],'hex'));
    return timingSafeEqual(value,Buffer.from(parts[5],'hex'))&&valid&&recognized;
  }
  return {hash,verify};
}
