import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {candidateView as candidates} from '../candidate-view.mjs';
import {transferContext} from '../logistics.mjs';
import {AuthError} from '../auth/errors.mjs';

const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])])):value;
const reject=(code,message)=>new AuthError(409,code,message);
export class PreviewTokens {
  constructor({now=Date.now,ttl=10*60*1000,limit=1000}={}){this.now=now;this.ttl=ttl;this.limit=limit;this.tokens=new Map();}
  issue(state,command,account,session){
    for(const [key,p] of this.tokens)if(p.expiresAt<=this.now())this.tokens.delete(key);
    if(this.tokens.size>=this.limit)throw new AuthError(429,'PREVIEW_LIMIT','预览请求较多，请稍后重试');
    const rows=candidates(state,command,account.school_id);
    const token=randomBytes(32).toString('base64url'),requestId=randomUUID(),expiresAt=this.now()+this.ttl;
    this.tokens.set(digest(token),{account:account.id,session:digest(session),command:canonical(command),rows,requestId,expiresAt,revision:state.events.length,context:transferContext(state)});
    return {rows,previewToken:token,requestId,expiresAt};
  }
  // Durable receipts use the engine's existing attempts/requestId mechanism;
  // no extra state fields, events, SQLite tables or cross-file transaction.
  receipt(state,account,requestId){
    if(typeof requestId!=='string'||!/^[a-f0-9-]{36}$/.test(requestId))throw new AuthError(400,'INVALID_REQUEST_ID','无效请求编号');
    const prefix=`b1:${account.id}:${requestId}:`;
    return state.attempts.find(a=>a.actor===account.school_id&&a.requestId?.startsWith(prefix));
  }
  resolve(state,command,account,session,token,requestId){
    const normalized=canonical(command),hash=digest(normalized),receipt=this.receipt(state,account,requestId);
    if(receipt){
      if(receipt.requestId!==`b1:${account.id}:${requestId}:${hash}`)throw reject('REQUEST_REUSED','此请求编号已用于不同内容，不能再次提交');
      return {recorded:true};
    }
    const p=this.tokens.get(digest(token));
    if(!p||p.account!==account.id||p.session!==digest(session)||p.requestId!==requestId)throw reject('PREVIEW_INVALID','预览已失效，请重新查看影响范围');
    if(p.expiresAt<=this.now())throw reject('PREVIEW_EXPIRED','预览已过期，请重新查看影响范围');
    const {exclude=[],forceInclude=[],overrideConfirmed=false,...base}=normalized;
    if(JSON.stringify(base)!==JSON.stringify(p.command))throw reject('PREVIEW_CHANGED','交接内容已变化，请重新预览');
    if(exclude.some(id=>!p.rows.some(r=>r.route===id&&r.eligible))||forceInclude.some(id=>!p.rows.some(r=>r.route===id&&r.overrideable)))throw reject('INVALID_SELECTION','选择项不属于本次有权限的候选邮路');
    return {command:{...command,expectedRevision:p.revision,expectedContext:p.context,requestId:`b1:${account.id}:${requestId}:${hash}`},consume:()=>this.tokens.delete(digest(token))};
  }
}
