import {randomUUID} from 'node:crypto';
import {normalizeUsername} from './service.mjs';
import {temporaryPassword} from './passwords.mjs';
// Privileged offline initialization only. No HTTP caller, no school self-promotion.
export async function createAdditionalAdmin(storage,passwords,input){
 const username=normalizeUsername(input);
 if(!username)throw Error('INVALID_USERNAME');
 const check=()=>{if(!storage.hasAdmin())throw Error('BOOTSTRAP_FIRST_ADMIN_REQUIRED');if(storage.accountByUsername(username))throw Error('USERNAME_EXISTS');};
 check();const password=temporaryPassword(),passwordHash=await passwords.hash(password);
 return storage.transaction(()=>{check();const id=randomUUID(),now=Date.now();storage.createAccount({id,username,password_hash:passwordHash,school_id:null,role:'organizer_admin',created_at:now});
  // NULL performer: privileged offline operator, not an authenticated web user.
  storage.audit('account_create',id,null,now);return {id,username,temporary_password:password};
 });
}
