import {randomUUID} from 'node:crypto';
import {AuthError,badCredentials,forbidden,invalid,unauthenticated} from './errors.mjs';
import {temporaryPassword,validateNewPassword} from './passwords.mjs';
import {hashToken,sessionToken} from './sessions.mjs';

export function normalizeUsername(value){
  // Validate the original ASCII input before any case conversion. The explicit
  // character check also rejects a trailing newline ($ may match before it).
  if(typeof value!=='string'||value.length<3||value.length>64||
    !/^[A-Za-z0-9]/.test(value)||/[^A-Za-z0-9._-]/.test(value))return null;
  return value.toLowerCase();
}
export function safeAccount(a){
  return {id:a.id,username:a.username,school_id:a.school_id,role:a.role,enabled:a.enabled,must_change_password:a.must_change_password,
    created_at:a.created_at,updated_at:a.updated_at,password_changed_at:a.password_changed_at,last_login_at:a.last_login_at};
}

export class AuthService {
  constructor(storage,passwords,{schools=()=>[],now=()=>Date.now(),sessionMs=7*86400000}={}){
    this.storage=storage;this.passwords=passwords;this.schools=schools;this.now=now;this.sessionMs=sessionMs;
    if(!Number.isSafeInteger(sessionMs)||sessionMs<1000||sessionMs>14*86400000)throw Error('Invalid session duration');
  }
  requireSession(token,{allowPasswordChange=false,role}={}){
    const hash=hashToken(token),session=hash&&this.storage.session(hash,this.now());
    if(!session)throw unauthenticated();
    const account=this.storage.accountById(session.account_id);
    if(!allowPasswordChange&&account.must_change_password)throw new AuthError(403,'PASSWORD_CHANGE_REQUIRED','请先修改临时密码');
    if(role&&account.role!==role)throw forbidden();
    return account;
  }
  me(token){
    try{return safeAccount(this.requireSession(token,{allowPasswordChange:true}));}
    catch(error){if(error.status===401)return null;throw error;}
  }
  #issue(account,now){
    const token=sessionToken();this.storage.addSession(hashToken(token),account.id,account.credential_version,now,now+this.sessionMs);
    return {token,account:safeAccount(account)};
  }
  async bootstrap(username){
    username=normalizeUsername(username);if(!username)throw invalid('用户名须为 3–64 位字母、数字、点、下划线或短横线');
    if(this.storage.hasAdmin())throw new AuthError(409,'ADMIN_EXISTS','已有管理员，拒绝重复初始化');
    const password=temporaryPassword(),passwordHash=await this.passwords.hash(password);
    return this.storage.transaction(()=>{
      if(this.storage.hasAdmin())throw new AuthError(409,'ADMIN_EXISTS','已有管理员，拒绝重复初始化');
      if(this.storage.accountByUsername(username))throw new AuthError(409,'USERNAME_EXISTS','用户名已存在');
      const now=this.now(),id=randomUUID();
      const account=this.storage.createAccount({id,username,password_hash:passwordHash,school_id:null,role:'organizer_admin',created_at:now});
      this.storage.audit('bootstrap_admin',id,id,now);
      return {account:safeAccount(account),temporary_password:password};
    });
  }
  async login(username,password,oldToken){
    const canonical=normalizeUsername(username),snapshot=canonical?this.storage.accountByUsername(canonical):null;
    const valid=await this.passwords.verify(password,snapshot?.password_hash);
    const result=this.storage.transaction(()=>{
      const now=this.now(),account=snapshot&&this.storage.accountById(snapshot.id);
      if(!valid||!account?.enabled||account.credential_version!==snapshot.credential_version){
        this.storage.audit('login_failure',account?.id||null,null,now,'denied');return null;
      }
      const oldHash=hashToken(oldToken);if(oldHash)this.storage.revokeSession(oldHash,now);
      this.storage.recordLogin(account.id,now);account.last_login_at=now;
      const issued=this.#issue(account,now);this.storage.audit('login_success',account.id,account.id,now);return issued;
    });
    if(!result)throw badCredentials();return result;
  }
  logout(token){
    this.storage.transaction(()=>{
      const hash=hashToken(token),session=hash&&this.storage.session(hash,this.now());
      if(session){const now=this.now();this.storage.revokeSession(hash,now);this.storage.audit('logout',session.account_id,session.account_id,now);}
    });
  }
  async changePassword(token,currentPassword,newPassword){
    const snapshot=this.requireSession(token,{allowPasswordChange:true});
    validateNewPassword(newPassword);
    if(!await this.passwords.verify(currentPassword,snapshot.password_hash))throw new AuthError(400,'CURRENT_PASSWORD_INVALID','当前密码不正确');
    if(currentPassword===newPassword)throw invalid('新密码不能与当前密码相同');
    const encoded=await this.passwords.hash(newPassword);
    return this.storage.transaction(()=>{
      const fresh=this.requireSession(token,{allowPasswordChange:true});
      if(fresh.credential_version!==snapshot.credential_version)throw unauthenticated();
      const now=this.now();this.storage.setPassword(fresh.id,encoded,false,now);this.storage.revokeAccountSessions(fresh.id,now);
      this.storage.audit(fresh.must_change_password?'first_password_change':'password_change',fresh.id,fresh.id,now);
      return this.#issue(this.storage.accountById(fresh.id),now);
    });
  }
  schoolOptions(token){this.requireSession(token,{role:'organizer_admin'});return this.schools().map(s=>({id:s.id,name:s.name}));}
  listAccounts(token,{school_id=null,offset=0,limit=50}={}){
    this.requireSession(token,{role:'organizer_admin'});
    if(!Number.isSafeInteger(offset)||offset<0||offset>100000||!Number.isSafeInteger(limit)||limit<1||limit>100)throw invalid('无效分页参数');
    if(school_id!==null&&(typeof school_id!=='string'||!this.schools().some(s=>s.id===school_id)))throw invalid('无效学校');
    return {accounts:this.storage.listSchoolsAccounts(school_id,offset,limit).map(safeAccount),total:this.storage.schoolAccountsCount(school_id),offset,limit};
  }
  async createSchoolAccount(token,{username,school_id}){
    this.requireSession(token,{role:'organizer_admin'});
    username=normalizeUsername(username);if(!username)throw invalid('用户名须为 3–64 位字母、数字、点、下划线或短横线');
    if(typeof school_id!=='string'||!this.schools().some(s=>s.id===school_id))throw invalid('请选择已有名单中的学校');
    const password=temporaryPassword(),passwordHash=await this.passwords.hash(password);
    return this.storage.transaction(()=>{
      const admin=this.requireSession(token,{role:'organizer_admin'});
      if(!this.schools().some(s=>s.id===school_id))throw invalid('学校名单已变化，请刷新');
      if(this.storage.accountByUsername(username))throw new AuthError(409,'USERNAME_EXISTS','用户名已存在');
      const now=this.now(),id=randomUUID();
      const account=this.storage.createAccount({id,username,password_hash:passwordHash,school_id,role:'school',created_at:now});
      this.storage.audit('account_create',id,admin.id,now);
      return {account:safeAccount(account),temporary_password:password};
    });
  }
  #schoolAccount(id){
    const account=typeof id==='string'?this.storage.accountById(id):null;
    if(!account||account.role!=='school')throw new AuthError(404,'ACCOUNT_NOT_FOUND','找不到可管理的学校账号');
    return account;
  }
  setEnabled(token,id,enabled){
    if(typeof enabled!=='boolean')throw invalid('启用状态必须是布尔值');
    return this.storage.transaction(()=>{
      const admin=this.requireSession(token,{role:'organizer_admin'}),account=this.#schoolAccount(id),now=this.now();
      if(account.enabled!==enabled){
        this.storage.setEnabled(id,enabled,now);this.storage.revokeAccountSessions(id,now);
        this.storage.audit(enabled?'account_enable':'account_disable',id,admin.id,now);
      }
      return {account:safeAccount(this.storage.accountById(id))};
    });
  }
  async resetPassword(token,id){
    this.requireSession(token,{role:'organizer_admin'});const snapshot=this.#schoolAccount(id);
    const password=temporaryPassword(),encoded=await this.passwords.hash(password);
    return this.storage.transaction(()=>{
      const admin=this.requireSession(token,{role:'organizer_admin'}),account=this.#schoolAccount(id);
      if(account.credential_version!==snapshot.credential_version)throw new AuthError(409,'ACCOUNT_CHANGED','账号已变化，请刷新后重试');
      const now=this.now();this.storage.setPassword(id,encoded,true,now);this.storage.revokeAccountSessions(id,now);
      this.storage.audit('password_reset',id,admin.id,now);
      return {account:safeAccount(this.storage.accountById(id)),temporary_password:password};
    });
  }
}
