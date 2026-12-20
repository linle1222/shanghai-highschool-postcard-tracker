import {AuthError} from '../auth/errors.mjs';
import {handoffRecords,handoffRecordDetail} from './handoff-records.mjs';
import {readSessionCookie} from '../auth/sessions.mjs';
import {requestContext,checkPostOrigin,readJson,fields} from '../auth/request-security.mjs';
import {createAuthHandler} from '../auth/http.mjs';
import {PreviewTokens} from './preview.mjs';
import {publicView,workbenchView} from './views.mjs';
import {adminCatalog,adminRead,adminDetail} from './admin-views.mjs';
import {effectiveDisplay} from '../overrides/model.mjs';
import {createPublicResponseCache} from './public-response-cache.mjs';
import {publicMetadata,publicRouteView} from './public-route-view.mjs';
import {createAuxiliaryHandler} from './auxiliary.mjs';
import {topologyDTO} from '../route-path.mjs';
import {directionView} from './effective-direction.mjs';
import {nodeWorkbenchCatalog,schoolCompoundPlan,compoundCandidatePage,nodePairView} from './node-workbench.mjs';
import {isFormalRouteMode} from '../production/effective-route.mjs';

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
  if(c.scope==='route'&&(!['string','number'].includes(typeof c.index)||!Number.isSafeInteger(Number(c.index))||Number(c.index)<0))throw invalid();
  if(submit){for(const key of ['exclude','forceInclude'])if(c[key]!==undefined)list(c[key]);if(c.overrideConfirmed!==undefined&&typeof c.overrideConfirmed!=='boolean')throw invalid();}
  return c;
}
function engineCall(fn){try{return fn();}catch(e){if(e instanceof AuthError)throw e;if(e.constructor!==Error)throw e;throw new AuthError(409,'LOGISTICS_REJECTED',e.message);}}

export function createApplication({service,config,coordinator,auxiliary,renderPage,renderAuth,serveAsset,previews=new PreviewTokens(),onInternalError=()=>{}}){
  const auth=createAuthHandler(service,config,{renderPage:renderAuth,serveAsset,onInternalError});
  if(!coordinator)throw Error('A unified commit coordinator is required');
  const store={get:()=>coordinator.get()};
  const publicResponse=createPublicResponseCache(coordinator);
  const auxiliaryHandler=createAuxiliaryHandler({storage:auxiliary,service});
  const json=(res,status,data)=>{res.statusCode=status;res.setHeader('Content-Type','application/json; charset=utf-8');res.end(JSON.stringify(data));};
  return async(req,res)=>{
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    try{
      const context=requestContext(req,config);
      if(!req.url.startsWith('/')||req.url.startsWith('//'))throw invalid();
      const url=new URL(req.url,config.origin),p=url.pathname;
      const token=readSessionCookie(req.headers.cookie,config.secure);
      if(req.method==='POST')checkPostOrigin(req,config);
      const extra=await auxiliaryHandler({req,url,token,ip:context.ip});
      if(extra!==null){json(res,200,extra);return;}
      if(p==='/api/auth/me'&&req.method==='GET'){json(res,200,{account:service.me(token),phase:'B3'});return;}
      if(p.startsWith('/api/auth/')||['/login','/change-password','/admin/accounts'].includes(p))return auth(req,res);
      if(p==='/account'&&req.method==='GET'){
        const a=service.me(token);res.statusCode=303;res.setHeader('Location',!a?'/login':a.must_change_password?'/change-password':a.role==='school'?'/workbench':'/admin');res.end();return;
      }
      if(p==='/api/state'&&req.method==='GET'){const body=publicResponse();res.statusCode=200;res.setHeader('Content-Type','application/json; charset=utf-8');res.end(body);return;}
      if(p==='/api/public/metadata'||p==='/api/public/routes'||p.startsWith('/api/public/routes/')){
        if(req.method!=='GET')throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持的请求方式');
        const params=Object.fromEntries(url.searchParams);
        if([...url.searchParams.keys()].length!==Object.keys(params).length)throw invalid();
        const state=store.get();
        if(p==='/api/public/metadata'){
          fields(params,[],[]);const display=coordinator.displaySnapshot();
          json(res,200,{...publicMetadata(state),displayVerified:display.verified});return;
        }
        let selector;
        if(p==='/api/public/routes'){
          fields(params,['cycle','from_school','to_school']);Object.values(params).forEach(v=>{text(v);if(!v)throw invalid();});selector=params;
        }else{
          fields(params,[],[]);let id;try{id=decodeURIComponent(p.slice('/api/public/routes/'.length));}catch{throw invalid();}
          text(id);if(!id||id.includes('/'))throw invalid();selector={id};
        }
        const view=publicRouteView(state,selector),display=coordinator.displaySnapshot();
        json(res,200,{...view,displayVerified:display.verified,effectiveDisplay:effectiveDisplay(display.rows,view.routes.map(r=>r.id),display)});return;
      }
      if(p.startsWith('/api/admin/')){
        const authorize=()=>service.requireSession(token,{role:'organizer_admin'});authorize();
        if(req.method==='GET'){
          const state=store.get();
          if(p==='/api/admin/node-catalog'){fields(Object.fromEntries(url.searchParams),['school']);text(url.searchParams.get('school'));json(res,200,nodeWorkbenchCatalog(state,url.searchParams.get('school')));return;}
          if(p==='/api/admin/handoffs'){fields(Object.fromEntries(url.searchParams),['cycle','school','batch','offset','limit'],[]);json(res,200,engineCall(()=>handoffRecords(state,url.searchParams)));return;}
          const handoff=p.match(/^\/api\/admin\/handoffs\/([A-Za-z0-9_-]+)$/);
          if(handoff){fields(Object.fromEntries(url.searchParams),['offset','limit','q'],[]);const value=engineCall(()=>handoffRecordDetail(state,handoff[1],url.searchParams));if(!value)throw new AuthError(404,'NOT_FOUND','交接记录不存在');json(res,200,value);return;}
          if(p==='/api/admin/direction'){const q=Object.fromEntries(url.searchParams);fields(q,['from','to','businessSchool']);Object.values(q).forEach(v=>text(v));json(res,200,engineCall(()=>directionView(state,q.from,q.to,q.businessSchool)));return;}
          if(p==='/api/admin/sorting-config'){json(res,200,{cycle:state.cycle,schools:state.schools.map(({id,name,district})=>({id,name,district})),hubs:{...state.hubs},...topologyDTO(state),frozen:state.events.length>0});return;}
          if(p==='/api/admin/overrides'){const display=coordinator.displaySnapshot();json(res,200,{rows:display.rows,verified:display.verified,records:coordinator.journal.overrideRecords(),history:coordinator.journal.overrideHistory()});return;}
          if(p==='/api/admin/workbench'){json(res,200,{...adminCatalog(state),health:coordinator.health(),counts:{routes:state.routes.filter(r=>r.cycle===state.cycle).length,facts:state.events.filter(e=>e.type==='fact'&&e.cycle===state.cycle).length}});return;}
          if(p==='/api/admin/operations'){fields(Object.fromEntries(url.searchParams),['offset','limit'],[]);const offset=Number(url.searchParams.get('offset')||0),limit=Number(url.searchParams.get('limit')||50);if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>100)throw invalid();json(res,200,{items:coordinator.journal.list(limit,offset),total:coordinator.journal.count()});return;}
          if(p==='/api/admin/recovery'){json(res,200,{...coordinator.health(),evidenceStorage:coordinator.journal.stats(),instructions:'仅停服务后的受限运维工具可核验恢复，网页不能解锁。'});return;}
          const detail=p.match(/^\/api\/admin\/(routes|facts|operations)\/([A-Za-z0-9_-]+)$/);
          if(detail){const result=detail[1]==='operations'?coordinator.journal.detail(detail[2]):adminDetail(state,detail[1],detail[2]);if(!result)throw new AuthError(404,'NOT_FOUND','记录不存在');json(res,200,result);return;}
          const list=p.match(/^\/api\/admin\/(routes|facts|batches)$/);
          if(list){fields(Object.fromEntries(url.searchParams),['cycle','offset','limit','from','to','active','school','route','batch'],[]);json(res,200,engineCall(()=>adminRead(state,list[1],url.searchParams)));return;}
        }
        if(req.method==='POST'&&p==='/api/admin/node-candidates'){
          const body=await readOperationJson(req);fields(body,['plan','offset','limit'],['plan']);json(res,200,engineCall(()=>compoundCandidatePage(store.get(),body.plan,authorize(),body.offset,body.limit)));return;
        }
        if(req.method==='POST'&&p==='/api/admin/operations/retire'){
          const body=await readOperationJson(req);fields(body,['requestId']);json(res,200,await coordinator.retireCompound(body,authorize,token));return;
        }
        if(req.method==='POST'&&['/api/admin/operations/preview','/api/admin/operations/commit'].includes(p)){
          const body=await readOperationJson(req),account=authorize();
          if(p.endsWith('/preview')){fields(body,['plan','requestId'],['plan']);json(res,200,coordinator.preview(body.plan,account,token,{requestId:body.requestId}));return;}
          fields(body,['plan','previewToken','requestId','confirmed']);json(res,200,await coordinator.commit(body,authorize,token));return;
        }
        throw new AuthError(404,'NOT_FOUND','管理员接口不存在');
      }
      if(p==='/api/workbench/node-catalog'||p.startsWith('/api/workbench/node/')){
        const authorize=()=>service.requireSession(token,{role:'school'}),account=authorize(),state=store.get();
        if(p==='/api/workbench/node-catalog'&&req.method==='GET'){
          if(isFormalRouteMode(state)){json(res,200,nodeWorkbenchCatalog(state,account.school_id));return;}
          const view=workbenchView(state,account.school_id),display=coordinator.displaySnapshot();
          json(res,200,{...view,writeHealth:coordinator.health(),displayVerified:display.verified,effectiveDisplay:effectiveDisplay(display.rows,view.routes.map(r=>r.id),display)});return;
        }
        if(p==='/api/workbench/node/pair'&&req.method==='GET'){
          const q=Object.fromEntries(url.searchParams);fields(q,['from','to']);Object.values(q).forEach(v=>text(v));
          const view=engineCall(()=>nodePairView(state,q.from,q.to,account.school_id)),display=coordinator.displaySnapshot();
          json(res,200,{...view,displayVerified:display.verified,effectiveDisplay:effectiveDisplay(display.rows,view.routeId?[view.routeId]:[],display)});return;
        }
        if(req.method!=='POST')throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持的请求方式');
        const body=await readOperationJson(req);authorize();
        if(p==='/api/workbench/node/candidates'){fields(body,['command','offset','limit'],['command']);json(res,200,engineCall(()=>compoundCandidatePage(store.get(),schoolCompoundPlan(object(body.command)),account,body.offset,body.limit)));return;}
        if(p==='/api/workbench/node/preview'){fields(body,['command','requestId'],['command','requestId']);json(res,200,coordinator.preview(schoolCompoundPlan(object(body.command)),account,token,{requestId:body.requestId}));return;}
        if(p==='/api/workbench/node/commit'){fields(body,['requestId','previewToken','confirmed']);json(res,200,await coordinator.commit(body,authorize,token));return;}
        if(p==='/api/workbench/node/retire'){fields(body,['requestId']);json(res,200,await coordinator.retireCompound(body,authorize,token));return;}
        throw new AuthError(404,'NOT_FOUND','交接接口不存在');
      }
      const known=['/api/workbench/state','/api/workbench/direction','/api/preview','/api/action','/api/route-maintenance','/api/workbench/operations/preview'];
      const receiptMatch=p.match(/^\/api\/requests\/([a-f0-9-]{36})$/);
      if(known.includes(p)||receiptMatch){
        const authorize=()=>{
          const a=service.requireSession(token,{role:'school'});
          if(!store.get().schools.some(s=>s.id===a.school_id))throw new AuthError(403,'SCHOOL_UNAVAILABLE','账号所属学校不在名单中');
          return a;
        };
        const account=authorize(),state=store.get();
        if(p==='/api/workbench/direction'&&req.method==='GET'){
          const params=Object.fromEntries(url.searchParams);fields(params,['from','to']);Object.values(params).forEach(v=>text(v));
          json(res,200,engineCall(()=>directionView(state,params.from,params.to,account.school_id)));return;
        }
        if(p==='/api/workbench/state'&&req.method==='GET'){const view=workbenchView(state,account.school_id),display=coordinator.displaySnapshot();json(res,200,{...view,writeHealth:coordinator.health(),displayVerified:display.verified,effectiveDisplay:effectiveDisplay(display.rows,view.routes.map(r=>r.id),display)});return;}
        if(receiptMatch&&req.method==='GET'){
          const result=coordinator.receipt(account,receiptMatch[1]);
          json(res,200,result||{requestId:receiptMatch[1],status:previews.receipt(state,account,receiptMatch[1])?'recorded':'unknown'});return;
        }
        if(req.method!=='POST'||p==='/api/workbench/state'||receiptMatch)throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持的请求方式');
        const body=await readOperationJson(req);authorize();
        fields(body,['command','previewToken','requestId','confirmed'],['command']);
        const c=object(body.command),latest=store.get();
        if(c.cycle!==latest.cycle)throw new AuthError(409,'CYCLE_CHANGED','活动届次不匹配，请刷新后重试');
        const maintenance=['create','updateCount','deactivate','reactivate'].includes(c.action);
        if(c.action==='first_fact'){
          if(p!=='/api/workbench/operations/preview'&&p!=='/api/action')throw invalid();
          commandFields(c,['action','cycle','fromSchool','toSchool','fact'],['action','cycle','fromSchool','toSchool','fact']);
          text(c.fromSchool);text(c.toSchool);object(c.fact);
        }else if(p==='/api/preview'||c.action==='fact')factCommand(c,p!=='/api/preview');
        else if(maintenance){
          const keys={create:['to','declaredCount'],updateCount:['route','declaredCount','expectedRecord'],deactivate:['route','confirmed','expectedRecord'],reactivate:['route','confirmed','expectedRecord']}[c.action];
          commandFields(c,['action','cycle',...keys],['action','cycle',...keys.filter(k=>k!=='expectedRecord')]);
          if(c.expectedRecord!==undefined){object(c.expectedRecord);fields(c.expectedRecord,['active','declaredCount']);}
        }else{
          if(!['retract','exclude'].includes(c.action))throw new AuthError(403,'COMMAND_DISABLED','不开放此操作');
          commandFields(c,['action','cycle','target','note',...(c.action==='exclude'?['exclude']:[])],['action','cycle','target',...(c.action==='exclude'?['exclude']:[])]);
          if(!latest.events.some(e=>e.id===c.target&&e.type==='fact'&&e.cycle===latest.cycle&&e.actor===account.school_id))throw new AuthError(403,'FACT_FORBIDDEN','目标记录不属于本校本届操作');
          if(c.action==='exclude')list(c.exclude);
        }
        const plan=schoolPlan(c,maintenance);
        if(p==='/api/preview'){
          const proof=coordinator.preview(plan,account,token,{selectionMutable:true});
          json(res,200,{previewToken:proof.previewToken,requestId:proof.requestId,expiresAt:proof.expiresAt,rows:proof.items[0].rows});return;
        }
        if(p==='/api/workbench/operations/preview'){json(res,200,coordinator.preview(plan,account,token,{requestId:body.requestId}));return;}
        if(p==='/api/route-maintenance'&&!maintenance||p==='/api/action'&&maintenance)throw invalid();
        text(body.previewToken,100);text(body.requestId,100);
        if(c.action==='fact'&&previews.receipt(latest,account,body.requestId)){
          previews.resolve(latest,c,account,token,body.previewToken,body.requestId);
          json(res,200,{message:'此前 B1 请求已处理，未重复写入',status:'recorded',requestId:body.requestId});return;
        }
        const result=await coordinator.commit({plan,previewToken:body.previewToken,requestId:body.requestId,confirmed:c.action==='fact'?true:body.confirmed},authorize,token);
        json(res,200,c.action==='fact'?{message:result.message,requestId:result.requestId,status:result.status}:result);return;
      }
      if(req.method==='GET'&&/^\/assets\/[A-Za-z0-9._-]+\.(js|css)$/.test(p)){
        const asset=await serveAsset(p);if(asset){res.setHeader('Content-Type',p.endsWith('.css')?'text/css; charset=utf-8':'text/javascript; charset=utf-8');res.end(asset);return;}
      }
      if(req.method==='GET'&&['/','/workbench','/admin'].includes(p)){
        if(p==='/workbench'){
          const a=service.me(token);if(!a||a.must_change_password){res.statusCode=303;res.setHeader('Location',a?'/change-password':'/login');res.end();return;}
          service.requireSession(token,{role:'school'});
        }
        if(p==='/admin')service.requireSession(token,{role:'organizer_admin'});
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


function schoolPlan(command,maintenance){
  if(command.action==='first_fact'){const {action,...c}=command;return {reason:command.fact?.note||'学校首次物流事实确认',items:[{type:'first_fact',command:c}]};}
  return {reason:command.note|| (maintenance?'学校登记维护':'学校交接或纠错确认'),items:[{type:maintenance?'route':command.action,command}]};
}
async function readOperationJson(req){
  const limit=512*1024;let size=0;const chunks=[];
  if(Number(req.headers['content-length'])>limit)throw new AuthError(413,'BODY_TOO_LARGE','计划过大，请拆分后重新预览');
  for await(const chunk of req){size+=chunk.length;if(size>limit)throw new AuthError(413,'BODY_TOO_LARGE','计划过大，请拆分后重新预览');chunks.push(chunk);}
  try{return object(JSON.parse(Buffer.concat(chunks).toString('utf8')));}catch{throw new AuthError(400,'INVALID_JSON','无效 JSON 请求');}
}
