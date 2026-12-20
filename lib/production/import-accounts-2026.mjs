import {randomUUID} from 'node:crypto';
import {validateImportRows} from './validate-2026.mjs';
import {SCHOOLS_2026} from './schools-2026.mjs';
export function checkEmptySchoolAccounts(storage,rows,adminId){
 const admin=storage.accountById(adminId);
 if(!admin||admin.role!=='organizer_admin'||!admin.enabled)throw Error('BOOTSTRAP_ADMIN_REQUIRED');
 if(storage.schoolAccountsCount(null)!==0)throw Error('EXISTING_SCHOOL_ACCOUNTS');
 for(const r of rows)if(storage.accountByUsername(r.username)||storage.schoolAccountsCount(r.id)!==0)throw Error('ACCOUNT_IDENTITY_CONFLICT');
 return admin;
}
// All hashing precedes the transaction. No new password/algorithm, no partial batch.
export async function importSchoolAccounts({storage,passwords,rows,adminId,schools=SCHOOLS_2026}){
 const summary=validateImportRows(rows,schools),admin=checkEmptySchoolAccounts(storage,rows,adminId),hashes=[];
 try{
  for(const r of rows)hashes.push(await passwords.hash(r.password));
  return storage.transaction(()=>{
   const fresh=checkEmptySchoolAccounts(storage,rows,adminId);
   if(fresh.credential_version!==admin.credential_version)throw Error('ADMIN_CHANGED');
   const now=Date.now();
   for(let i=0;i<rows.length;i++){const id=randomUUID(),r=rows[i];storage.createAccount({id,username:r.username,school_id:r.id,role:'school',password_hash:hashes[i],created_at:now});storage.audit('account_create',id,adminId,now);}
   return {created:summary.accountsToCreate,schools:summary.schools,districts:summary.districts};
  });
 }finally{hashes.fill(null);}
}
