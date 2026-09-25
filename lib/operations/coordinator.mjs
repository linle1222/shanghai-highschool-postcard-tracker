import fs from 'node:fs';
import path from 'node:path';
import {randomBytes,randomUUID} from 'node:crypto';
import {AuthError} from '../auth/errors.mjs';
import {OperationStorage} from '../auth/operation-storage.mjs';
import {acquireWriter,syncDirectory} from './writer-lock.mjs';
import {evaluatePlan,hash} from './plan.mjs';
import {captureVersion,matchesVersion} from './version-policy.mjs';
import {isOverridePlan,evaluateOverrides,targetVersions,checkOverrides} from '../overrides/model.mjs';
import {POLICY_VERSION,RULE_VERSION,MODES,proveDependencies,impactContract} from './dependency-policy.mjs';
import {mergeValidatedDelta} from './validated-delta.mjs';
import {assertRuleBindings} from './rule-bindings.mjs';

const conflict=message=>new AuthError(409,'PLAN_STALE',message);
export class Coordinator {
  constructor({file,database,now=Date.now,fault=()=>{},minimumFreeBytes=256*1024*1024,readOnly=false,concurrency='strict'}){
    if(!MODES.includes(concurrency))throw Error('Unknown concurrency policy');this.concurrency=concurrency;
    if(concurrency!=='strict')assertRuleBindings();
    this.now=now;this.fault=fault;this.minimumFreeBytes=minimumFreeBytes;this.previews=new Map();this.tail=Promise.resolve();this.frozen=false;this.closed=false;
    this.lock=readOnly?null:acquireWriter(file);this.file=readOnly?fs.realpathSync(file):this.lock.file;
    try{
      this.journal=new OperationStorage(database,{readOnly,c1:concurrency==='strict'?'auto':true});const bytes=fs.readFileSync(this.file);
      if(!readOnly)this.journal.initialize(this.file,bytes);
      const c=this.journal.control();if(!c||c.state_path!==this.file)throw Error('Journal/file pairing mismatch');this.frozen=readOnly||!!c.pending||c.head!==hash(bytes);
      this.state=JSON.parse(this.journal.bytes(c.head));
      this.frozen ||= this.journal.displayControl().checked_head!==c.head;
      if(!readOnly&&!this.frozen)this.journal.initializeAllocator(this.state);
    }catch(e){this.journal?.close();/* Keep claim as evidence after uncertain initialization. */throw e;}
  }
  get(){return structuredClone(this.state);}
  version(){return captureVersion(this.journal.control(),this.state);}
  health(){return {writable:!this.frozen&&!this.closed,pending:this.journal.control().pending,sequence:this.journal.control().sequence};}
  guard(){if(this.frozen||this.closed)throw new AuthError(503,'WRITES_PAUSED','物流写入暂停，须停服务核验恢复');try{this.lock.assertOwned();this.journal.assertAllocator();const c=this.journal.control();if(c.pending||this.journal.displayControl().checked_head!==c.head||hash(fs.readFileSync(this.file))!==c.head)throw Error('Commit head mismatch');}catch{this.frozen=true;throw new AuthError(503,'WRITES_PAUSED','写入占用或物流文件校验失败，须停服务核验');}}
  evaluate(plan,account,options){try{return isOverridePlan(plan)?evaluateOverrides(this.state,this.journal.overrides(),plan,account,{...options,logisticsVersion:this.version()}):evaluatePlan(this.state,plan,account,options);}catch(e){if(e instanceof AuthError)throw e;if(e.constructor===Error)throw new AuthError(409,'PLAN_REJECTED',e.message);throw e;}}
  preview(plan,account,session,{selectionMutable=false,requestId:retryId}={}){
    this.guard();for(const [k,p] of this.previews)if(p.expiresAt<=this.now())this.previews.delete(k);
    if(retryId!==undefined&&(typeof retryId!=='string'||!/^[a-f0-9-]{36}$/.test(retryId)))throw conflict('预览请求编号无效');
    if(retryId)for(const p of this.previews.values())if(p.account===account.id&&p.requestId===retryId){if(p.session!==hash(session)||p.planHash!==hash(plan))throw conflict('预览请求编号已用于其他计划');return structuredClone(p.proof);}
    if(this.previews.size>=1000)throw new AuthError(429,'PREVIEW_LIMIT','预览请求较多');
    const creates=this.journal.concurrencyEnabled()&&Array.isArray(plan?.items)&&plan.items.some(i=>i?.type==='route'&&i.command?.action==='create');
    if(!creates)this.evaluate(plan,account); // Creation validation uses proposed server allocation inside the reservation transaction.
    const previewToken=randomBytes(32).toString('base64url'),requestId=retryId||randomUUID();let expiresAt=this.now()+600000,allocations={};
    if(this.journal.concurrencyEnabled()&&!isOverridePlan(plan))try{
      allocations=this.journal.reserve(this.state,plan,account,session,requestId,this.now(),a=>this.evaluate(plan,account,{allocations:a}),this.fault);
      expiresAt=Math.min(expiresAt,this.journal.reservationExpiry(account.id,requestId)??expiresAt);
    }catch(e){if(e instanceof AuthError)throw e;this.frozen=true;throw new AuthError(503,'WRITES_PAUSED','编号预留结果待核验，物流写入暂停');}
    const result=this.evaluate(plan,account,{allocations}),proof={previewToken,requestId,expiresAt,changed:result.changed,items:result.results.map(({eventIds,...r})=>r)};
    this.previews.set(hash(previewToken),{account:account.id,session:hash(session),planHash:hash(plan),selectionMutable,baseHash:hash(selectionBase(plan)),version:this.version(),requestId,expiresAt,overrideVersions:isOverridePlan(plan)?targetVersions(plan,this.journal.overrides()):null,
      policyVersion:POLICY_VERSION,ruleVersion:RULE_VERSION,baseState:structuredClone(this.state),allocations,proof,impact:impactContract(result)});
    return proof;
  }
  receipt(account,requestId){const op=this.journal.find(account.id,requestId);return op?{operationId:op.id,status:op.status,...(op.status==='committed'?JSON.parse(op.result):{})}:null;}
  commit({plan,previewToken,requestId,confirmed},authorize,session){
    const job=()=>this.#commit({plan,previewToken,requestId,confirmed},authorize,session);
    const promise=this.tail.then(job);this.tail=promise.catch(()=>{});return promise;
  }
  #commit(body,authorize,session){
    const account=authorize(),{plan,previewToken,requestId,confirmed}=body;
    if(this.concurrency!=='strict')try{assertRuleBindings();}catch{throw conflict('物流规则源已变化，旧依赖策略不可继续使用');}
    if(typeof requestId!=='string'||!/^[a-f0-9-]{36}$/.test(requestId))throw conflict('请求编号无效');
    const requestHash=hash(plan),old=this.journal.find(account.id,requestId);
    if(old){if(old.request_hash!==requestHash)throw conflict('请求编号已用于不同内容');if(old.status==='committed')return JSON.parse(old.result);throw conflict('原请求尚未完成或已取消，请核查操作记录');}
    this.guard();const p=typeof previewToken==='string'&&this.previews.get(hash(previewToken));
    if(p&&p.expiresAt<=this.now())throw new AuthError(409,'PREVIEW_EXPIRED','预览已过期，请重新查看影响范围');
    if(!p||p.account!==account.id||p.session!==hash(session)||p.requestId!==requestId||
      (p.planHash!==requestHash&&!(p.selectionMutable&&p.baseHash===hash(selectionBase(plan)))))throw conflict('预览过期或计划已变化，请重新预览');
    if(confirmed!==true)throw conflict('请二次确认整个计划');
    if(this.concurrency!=='strict'&&(p.policyVersion!==POLICY_VERSION||p.ruleVersion!==RULE_VERSION))throw conflict('依赖策略或业务规则版本已变化，请重新预览');
    if(p.overrideVersions&&hash(p.overrideVersions)!==hash(targetVersions(plan,this.journal.overrides())))throw conflict('目标人工调整已变化，请重新预览');
    const id=randomUUID(),currentVersion=this.version(),strict=matchesVersion(p.version,currentVersion);
    let strategy='strict',evaluated;
    if(!strict){
      if(this.concurrency==='strict'||isOverridePlan(plan))throw conflict('全局物流数据已变化，请重新预览');
      let proof={accepted:false,reason:'evidence-gap'},reference='not-run';
      try{if(hash(p.baseState)!==p.version.state)throw Error('Preview baseline changed');const chain=this.journal.dependencyChain(p.version,currentVersion);proof=proveDependencies(p.baseState,this.state,plan,account,chain,{mode:this.concurrency,policyVersion:p.policyVersion,ruleVersion:p.ruleVersion});}catch{}
      if(this.concurrency==='shadow'){
        try{const old=evaluatePlan(p.baseState,plan,account,{requestId,allocations:p.allocations}),serial=evaluatePlan(this.state,plan,account,{requestId,allocations:p.allocations});reference=hash(impactContract(old))===hash(impactContract(serial))?'same-impact':'changed-impact';}catch{reference='rejected';}
        this.journal.recordShadow({strict:'reject',dependency:proof.accepted?'would-accept':'would-reject',reference,reason:proof.reason,unnecessary:reference==='same-impact',trueConflict:reference==='changed-impact'||reference==='rejected',conservative:!proof.accepted&&reference==='same-impact',blocking:proof.accepted&&reference!=='same-impact'});
        throw conflict('影子模式仍按严格全局策略拒绝，请重新预览');
      }
      if(!proof.accepted)throw conflict('相关依赖已变化或无法证明安全，请重新预览');
      try{const original=evaluatePlan(p.baseState,plan,account,{requestId,allocations:p.allocations});
        if(p.planHash===requestHash&&hash(impactContract(original))!==hash(p.impact))throw Error('Original impact contract changed');
        if(p.selectionMutable&&hash(original.results.map(r=>r.rows))!==hash(p.impact.map(r=>r.rows)))throw Error('Original candidate contract changed');
        evaluated=mergeValidatedDelta(p.baseState,original,this.state,plan,p.allocations);
      }catch{throw conflict('增量超出已验证写集合，请重新预览');}
      strategy='dependency-proof';
    }else evaluated=this.evaluate(plan,account,{requestId,operationId:id,allocations:p.allocations});
    const previewEvidence={strategy,policyVersion:p.policyVersion,ruleVersion:p.ruleVersion,previewBase:p.version,commitBase:currentVersion,planHash:requestHash,impactHash:hash(impactContract(evaluated))};
    if(this.concurrency==='shadow'&&strict&&!isOverridePlan(plan))this.journal.recordShadow({strict:'accept',dependency:'would-accept',reference:'same-impact',reason:'unchanged-global-base',unnecessary:false,blocking:false});
    if(isOverridePlan(plan)){
      const bytes=fs.readFileSync(this.file),result={message:'人工展示调整已记录，物流事实未改变',operationId:id,requestId,status:'recorded',changed:evaluated.changed};
      try{this.journal.commitDisplay({id,account,requestId,requestHash,cycle:this.state.cycle,plan,result,base_sequence:p.version.sequence},bytes,evaluated.results,evaluated,this.fault);this.fault('display_after_commit');this.previews.delete(hash(previewToken));return result;}
      catch{this.frozen=true;throw new AuthError(500,'WRITES_PAUSED','人工调整提交结果须核验，已暂停写入');}
    }
    const before=fs.readFileSync(this.file),after=evaluated.changed?Buffer.from(JSON.stringify(evaluated.state,null,2)):before;
    const result={message:evaluated.changed?'整个计划已提交':'无需变更，已记录审计',operationId:id,requestId,status:'recorded',changed:evaluated.changed};
    const space=fs.statfsSync(path.dirname(this.file));if(space.bavail*space.bsize<this.minimumFreeBytes+(before.length+after.length)*6)throw new AuthError(503,'DISK_HEADROOM','磁盘恢复证据空间不足，未提交');
    try{
      this.fault('before_prepare');
      const display=checkOverrides(evaluated.state,this.journal.overrides(),{operationId:id});
      this.journal.prepare({id,account,requestId,requestHash,cycle:this.state.cycle,plan,changed:evaluated.changed,result,base_sequence:currentVersion.sequence,previewEvidence},before,after,evaluated.results,display);
      this.fault('after_prepare');
      if(evaluated.changed){
        this.lock.assertOwned();if(hash(fs.readFileSync(this.file))!==hash(before))throw Error('File changed after prepare');
        const tmp=path.join(path.dirname(this.file),`.operation-${id}.tmp`),fd=fs.openSync(tmp,'wx',0o600);
        try{fs.writeFileSync(fd,after);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}this.fault('after_temp');
        if(hash(fs.readFileSync(tmp))!==hash(after))throw Error('Temporary commit hash mismatch');
        this.fault('before_rename');fs.renameSync(tmp,this.file);syncDirectory(path.dirname(this.file));this.fault('after_rename');
      }
      if(hash(fs.readFileSync(this.file))!==hash(after))throw Error('Committed bytes mismatch');
      this.fault('before_finalize');this.journal.finish(id);this.state=evaluated.changed?evaluated.state:this.state;this.fault('after_finalize');
      this.previews.delete(hash(previewToken));return result;
    }catch(e){this.frozen=true;throw new AuthError(500,'WRITES_PAUSED','提交结果须核验，已暂停全部物流写入');}
  }
  async close(){if(this.closed)return;this.closed=true;await this.tail;if(this.lock&&!this.frozen&&!this.journal.control().pending)this.lock.release();this.journal.close();}
  displaySnapshot(){try{const control=this.journal.control(),display=this.journal.displayControl();return {rows:this.journal.overrides(),verified:!this.frozen&&!control.pending&&display.checked_head===control.head&&hash(fs.readFileSync(this.file))===control.head};}catch{throw new AuthError(503,'DISPLAY_UNAVAILABLE','当前进度暂无法核实，请稍后查询');}}
}

function selectionBase(plan){
  const base=structuredClone(plan);
  // Only the original school single-Fact checkbox interaction may vary these
  // fields. Whole administrator plans always bind the complete reviewed plan.
  if(base.items?.length===1&&base.items[0].type==='fact')for(const k of ['exclude','forceInclude','overrideConfirmed'])delete base.items[0].command[k];
  return base;
}
