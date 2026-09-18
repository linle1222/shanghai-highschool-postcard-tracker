import {apply} from '../engine.mjs';
import {maintainSchoolRoute} from '../route-maintenance.mjs';
import {AuthError} from '../auth/errors.mjs';
import {readSessionCookie} from '../auth/sessions.mjs';
import {requestContext,checkPostOrigin,readJson,fields} from '../auth/request-security.mjs';
import {createAuthHandler} from '../auth/http.mjs';
import {PreviewTokens} from './preview.mjs';
import {publicView,workbenchView} from './views.mjs';

const invalid=()=>new AuthError(400,'INVALID_COMMAND','交接指令或字段不符合要求');
function object(value){if(!value||typeof value!=='object'||Array.isArray(value))throw invalid();return value;}
function text(value,max=200){if(typeof value!=='string'||value.length>max||/[\u0000-\u001f]/.test(value))throw invalid();}
function list(value){if(!Array.isArray(value)||value.length>2000||new Set(value).size!==value.length)throw invalid();value.forEach(x=>text(x));}
function commandFields(c,keys,required){object(c);fields(c,keys,required);}
function factCommand(c,submit=false){
  const base=['action','cycle','batch','occurred_at','note','reportMissing'];
  const node=c.scope==='route'?['scope','route','index','kind']:['fromNode','toNode'];
  commandFields(c,[...base,...node,...(submit?['exclude','forceInclude','overrideConfirmed']:[])],['action','cycle','batch','occurred_at',...node]);
  if(c.action!=='fact')throw invalid();
  for(const key of ['cycle','batch','occurred_at',...node.filter(k=>k!=='index')])text(c[key]);
  if(c.note!==undefined)text(c.note,2000);
  if(c.reportMissing!==undefined&&typeof c.reportMissing!=='boolean')throw invalid();
  if(c.scope==='route'&&(!['string','number'].includes(typeof c.index)||!Number.isInteger(Number(c.index))||Number(c.index)<0||Number(c.index)>5))throw invalid();
  if(submit){for(const key of ['exclude','forceInclude'])if(c[key]!==undefined)list(c[key]);if(c.overrideConfirmed!==undefined&&typeof c.overrideConfirmed!=='boolean')throw invalid();}
  return c;
}
function engineCall(fn){try{return fn();}catch(e){if(e instanceof AuthError)throw e;if(e.constructor!==Error)throw e;throw new AuthError(409,'LOGISTICS_REJECTED',e.message);}}

export function createApplication({service,config,store,renderPage,renderAuth,serveAsset,previews=new PreviewTokens(),onInternalError=()=>{}}){
  const auth=createAuthHandler(service,config,{renderPage:renderAuth,serveAsset,onInternalError});
  let writeFailed=false;
  const json=(res,status,data)=>{res.statusCode=status;res.setHeader('Content-Type','application/json; charset=utf-8');res.end(JSON.stringify(data));};
  const save=next=>{try{store.save(next);}catch(e){writeFailed=true;throw e;}};
  return async(req,res)=>{
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    try{
      requestContext(req,config);
      if(!req.url.startsWith('/')||req.url.startsWith('//'))throw invalid();
      const url=new URL(req.url,config.origin),p=url.pathname;
      const token=readSessionCookie(req.headers.cookie,config.secure);
      if(req.method==='POST')checkPostOrigin(req,config);
      if(p==='/api/auth/me'&&req.method==='GET'){json(res,200,{account:service.me(token),phase:'B1'});return;}
      if(p.startsWith('/api/auth/')||['/login','/change-password','/admin/accounts'].includes(p))return auth(req,res);
      if(p==='/account'&&req.method==='GET'){
        const a=service.me(token);res.statusCode=303;res.setHeader('Location',!a?'/login':a.must_change_password?'/change-password':a.role==='school'?'/workbench':'/admin/accounts');res.end();return;
      }
      if(p==='/api/state'&&req.method==='GET'){json(res,200,publicView(store.get()));return;}
      const known=['/api/workbench/state','/api/preview','/api/action','/api/route-maintenance'];
      const receiptMatch=p.match(/^\/api\/requests\/([a-f0-9-]{36})$/);
      if(known.includes(p)||receiptMatch){
        const account=service.requireSession(token,{role:'school'}),state=store.get();
        if(!state.schools.some(s=>s.id===account.school_id))throw new AuthError(403,'SCHOOL_UNAVAILABLE','账号所属学校不在当前学校名单中');
        if(p==='/api/workbench/state'&&req.method==='GET'){json(res,200,workbenchView(state,account.school_id));return;}
        if(receiptMatch&&req.method==='GET'){json(res,200,{requestId:receiptMatch[1],status:previews.receipt(state,account,receiptMatch[1])?'recorded':'unknown'});return;}
        if(req.method!=='POST'||p==='/api/workbench/state'||receiptMatch)throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持的请求方式');
        const body=await readJson(req);
        const current=service.requireSession(token,{role:'school'});
        if(current.id!==account.id||current.school_id!==account.school_id)throw new AuthError(403,'IDENTITY_CHANGED','账号身份已变化');
        const latest=store.get();
        fields(body,p==='/api/action'?['command','previewToken','requestId']:['command'],['command']);
        const c=object(body.command),school=account.school_id;
        if(c.cycle!==latest.cycle)throw new AuthError(409,'CYCLE_CHANGED','活动届次不匹配，请刷新后重试');
        if(p==='/api/preview'){factCommand(c);json(res,200,engineCall(()=>previews.issue(latest,c,account,token)));return;}
        if(writeFailed)throw new AuthError(503,'WRITES_PAUSED','写入结果待核实，物流写入已暂停，请联系管理员');
        if(p==='/api/route-maintenance'){
          const keys={create:['to','declaredCount'],updateCount:['route','declaredCount','expectedRecord'],deactivate:['route','confirmed','expectedRecord']}[c.action];
          if(!keys)throw invalid();commandFields(c,['action','cycle',...keys],['action','cycle',...keys.filter(k=>k!=='expectedRecord')]);
          if(c.expectedRecord!==undefined){object(c.expectedRecord);fields(c.expectedRecord,['active','declaredCount']);}
          const result=engineCall(()=>maintainSchoolRoute(latest,c,school));save(result.state);json(res,200,{message:result.result.message});return;
        }
        if(c.action==='fact'){
          factCommand(c,true);text(body.previewToken,100);text(body.requestId,100);
          const resolved=previews.resolve(latest,c,account,token,body.previewToken,body.requestId);
          if(resolved.recorded){json(res,200,{message:'此前已确认，本次未重复写入',requestId:body.requestId,status:'recorded'});return;}
          const next=structuredClone(latest),start=next.events.length,result=engineCall(()=>apply(next,resolved.command,school));
          for(const e of next.events.slice(start))if(e.type==='fact')e.actor_account=account.id;
          save(next);resolved.consume();json(res,200,{message:result.message,requestId:body.requestId,status:'recorded'});return;
        }
        if(!['retract','exclude'].includes(c.action))throw new AuthError(403,'COMMAND_DISABLED','B1 不开放此操作');
        fields(body,['command']);commandFields(c,['action','cycle','target','note',...(c.action==='exclude'?['exclude']:[])],['action','cycle','target',...(c.action==='exclude'?['exclude']:[])]);
        text(c.target);if(c.note!==undefined)text(c.note,2000);if(c.action==='exclude')list(c.exclude);
        if(!latest.events.some(e=>e.id===c.target&&e.type==='fact'&&e.cycle===latest.cycle&&e.actor===school))throw new AuthError(403,'FACT_FORBIDDEN','目标记录不属于本校本届操作');
        const next=structuredClone(latest),start=next.events.length,result=engineCall(()=>apply(next,c,school));
        for(const e of next.events.slice(start))if(e.type==='fact')e.actor_account=account.id;
        save(next);json(res,200,{message:result.message});return;
      }
      if(req.method==='GET'&&/^\/assets\/[A-Za-z0-9._-]+\.(js|css)$/.test(p)){
        const asset=await serveAsset(p);if(asset){res.setHeader('Content-Type',p.endsWith('.css')?'text/css; charset=utf-8':'text/javascript; charset=utf-8');res.end(asset);return;}
      }
      if(req.method==='GET'&&['/','/workbench'].includes(p)){
        if(p==='/workbench'){
          const a=service.me(token);if(!a||a.must_change_password){res.statusCode=303;res.setHeader('Location',a?'/change-password':'/login');res.end();return;}
          service.requireSession(token,{role:'school'});
        }
        res.setHeader('Content-Type','text/html; charset=utf-8');res.end(await renderPage());return;
      }
      throw new AuthError(404,'NOT_FOUND','页面或接口不存在');
    }catch(e){
      if(res.headersSent){res.destroy();return;}
      if(e instanceof AuthError)json(res,e.status,{error:e.message,code:e.code});
      else{onInternalError();json(res,500,{error:'服务暂时不可用，请稍后重试',code:'INTERNAL_ERROR'});}
    }
  };
}
