import fs from 'node:fs';
import path from 'node:path';
import {randomBytes,randomUUID} from 'node:crypto';
import {AuthError} from '../auth/errors.mjs';
import {OperationStorage} from '../auth/operation-storage.mjs';
import {acquireWriter,syncDirectory} from './writer-lock.mjs';
import {evaluatePlan,hash} from './plan.mjs';
import {captureVersion,matchesVersion} from './version-policy.mjs';
import {isOverridePlan,evaluateOverrides,targetVersions,checkOverrides} from '../overrides/model.mjs';

const conflict=message=>new AuthError(409,'PLAN_STALE',message);
export class Coordinator {
  constructor({file,database,now=Date.now,fault=()=>{},minimumFreeBytes=256*1024*1024,readOnly=false}){
    this.now=now;this.fault=fault;this.minimumFreeBytes=minimumFreeBytes;this.previews=new Map();this.tail=Promise.resolve();this.frozen=false;this.closed=false;
    this.lock=readOnly?null:acquireWriter(file);this.file=readOnly?fs.realpathSync(file):this.lock.file;
    try{
      this.journal=new OperationStorage(database,{readOnly});const bytes=fs.readFileSync(this.file);
      if(!readOnly)this.journal.initialize(this.file,bytes);
      const c=this.journal.control();if(!c||c.state_path!==this.file)throw Error('Journal/file pairing mismatch');this.frozen=readOnly||!!c.pending||c.head!==hash(bytes);
      this.state=JSON.parse(this.journal.bytes(c.head));
      this.frozen ||= this.journal.displayControl().checked_head!==c.head;
    }catch(e){this.journal?.close();/* Keep claim as evidence after uncertain initialization. */throw e;}
  }
  get(){return structuredClone(this.state);}
  version(){return captureVersion(this.journal.control(),this.state);}
  health(){return {writable:!this.frozen&&!this.closed,pending:this.journal.control().pending,sequence:this.journal.control().sequence};}
  guard(){if(this.frozen||this.closed)throw new AuthError(503,'WRITES_PAUSED','物流写入暂停，须停服务核验恢复');try{this.lock.assertOwned();const c=this.journal.control();if(c.pending||this.journal.displayControl().checked_head!==c.head||hash(fs.readFileSync(this.file))!==c.head)throw Error('Commit head mismatch');}catch{this.frozen=true;throw new AuthError(503,'WRITES_PAUSED','写入占用或物流文件校验失败，须停服务核验');}}
  evaluate(plan,account,options){try{return isOverridePlan(plan)?evaluateOverrides(this.state,this.journal.overrides(),plan,account,{...options,logisticsVersion:this.version()}):evaluatePlan(this.state,plan,account,options);}catch(e){if(e instanceof AuthError)throw e;if(e.constructor===Error)throw new AuthError(409,'PLAN_REJECTED',e.message);throw e;}}
  preview(plan,account,session,{selectionMutable=false}={}){
    this.guard();for(const [k,p] of this.previews)if(p.expiresAt<=this.now())this.previews.delete(k);
    if(this.previews.size>=1000)throw new AuthError(429,'PREVIEW_LIMIT','预览请求较多');
    const result=this.evaluate(plan,account),previewToken=randomBytes(32).toString('base64url'),requestId=randomUUID(),expiresAt=this.now()+600000;
    this.previews.set(hash(previewToken),{account:account.id,session:hash(session),planHash:hash(plan),selectionMutable,baseHash:hash(selectionBase(plan)),version:this.version(),requestId,expiresAt,overrideVersions:isOverridePlan(plan)?targetVersions(plan,this.journal.overrides()):null});
    return {previewToken,requestId,expiresAt,changed:result.changed,items:result.results.map(({eventIds,...r})=>r)};
  }
  receipt(account,requestId){const op=this.journal.find(account.id,requestId);return op?{operationId:op.id,status:op.status,...(op.status==='committed'?JSON.parse(op.result):{})}:null;}
  commit({plan,previewToken,requestId,confirmed},authorize,session){
    const job=()=>this.#commit({plan,previewToken,requestId,confirmed},authorize,session);
    const promise=this.tail.then(job);this.tail=promise.catch(()=>{});return promise;
  }
  #commit(body,authorize,session){
    const account=authorize(),{plan,previewToken,requestId,confirmed}=body;
    if(typeof requestId!=='string'||!/^[a-f0-9-]{36}$/.test(requestId))throw conflict('请求编号无效');
    const requestHash=hash(plan),old=this.journal.find(account.id,requestId);
    if(old){if(old.request_hash!==requestHash)throw conflict('请求编号已用于不同内容');if(old.status==='committed')return JSON.parse(old.result);throw conflict('原请求尚未完成或已取消，请核查操作记录');}
    this.guard();const p=typeof previewToken==='string'&&this.previews.get(hash(previewToken));
    if(p&&p.expiresAt<=this.now())throw new AuthError(409,'PREVIEW_EXPIRED','预览已过期，请重新查看影响范围');
    if(!p||p.account!==account.id||p.session!==hash(session)||p.requestId!==requestId||
      (p.planHash!==requestHash&&!(p.selectionMutable&&p.baseHash===hash(selectionBase(plan))))||!matchesVersion(p.version,this.version()))throw conflict('预览过期或全局物流数据已变化，请重新预览');
    if(confirmed!==true)throw conflict('请二次确认整个计划');
    if(p.overrideVersions&&hash(p.overrideVersions)!==hash(targetVersions(plan,this.journal.overrides())))throw conflict('目标人工调整已变化，请重新预览');
    const id=randomUUID(),evaluated=this.evaluate(plan,account,{requestId,operationId:id});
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
      this.journal.prepare({id,account,requestId,requestHash,cycle:this.state.cycle,plan,changed:evaluated.changed,result,base_sequence:p.version.sequence},before,after,evaluated.results,display);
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
