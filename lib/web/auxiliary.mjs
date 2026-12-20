import {AuthError} from '../auth/errors.mjs';
import {fields} from '../auth/request-security.mjs';
import {WindowLimiter} from '../auth/rate-limit.mjs';

export async function readAuxiliaryJson(req){
 const limit=64*1024;let size=0;const chunks=[];
 if(Number(req.headers['content-length'])>limit)throw new AuthError(413,'BODY_TOO_LARGE','请求内容过大');
 for await(const chunk of req){size+=chunk.length;if(size>limit)throw new AuthError(413,'BODY_TOO_LARGE','请求内容过大');chunks.push(chunk);}
 try{const v=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(!v||typeof v!=='object'||Array.isArray(v))throw Error();return v;}catch{throw new AuthError(400,'INVALID_JSON','无效 JSON 请求');}
}
function text(v,max,required=true){if(typeof v!=='string'||Array.from(v).length>max||required&&!v.trim()||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v))throw new AuthError(400,'INVALID_TEXT','文字为空、过长或包含无效字符');return v;}
export function announcementInput(v){fields(v,['title','body','pinned','active']);text(v.title,120);text(v.body,10000);if(typeof v.pinned!=='boolean'||typeof v.active!=='boolean')throw new AuthError(400,'INVALID_FIELDS','公告状态无效');return v;}
export function feedbackInput(v){fields(v,['category','body','contact'],['category','body']);if(!['bug','suggestion','question','other'].includes(v.category))throw new AuthError(400,'INVALID_CATEGORY','请选择反馈类型');return {category:v.category,body:text(v.body,10000),contact:text(v.contact??'',200,false)};}
function paging(url){const p=Object.fromEntries(url.searchParams);fields(p,['offset','limit'],[]);if([...url.searchParams].length!==Object.keys(p).length)throw new AuthError(400,'INVALID_FIELDS','参数重复');const offset=Number(p.offset||0),limit=Number(p.limit||50);if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>100)throw new AuthError(400,'INVALID_FIELDS','分页无效');return {offset,limit};}
export function createAuxiliaryHandler({storage,service,limiter=new WindowLimiter()}){
 return async({req,url,token,ip})=>{
  const p=url.pathname,publicList=p==='/api/public/announcements',submit=p==='/api/public/feedback',admin=p.startsWith('/api/admin/announcements')||p.startsWith('/api/admin/feedback')||p==='/api/admin/auxiliary';
  if(!publicList&&!submit&&!admin)return null;
  const account=admin?service.requireSession(token,{role:'organizer_admin'}):null;
  if(!storage)throw new AuthError(503,'AUXILIARY_UNAVAILABLE','功能暂未启用');
  if(publicList&&req.method==='GET')return {items:storage.announcements({publicOnly:true,...paging(url)})};
  if(submit&&req.method==='POST'){
   if(!storage.owner())throw new AuthError(503,'FEEDBACK_UNAVAILABLE','反馈功能暂未启用');
   limiter.consume('feedback:'+ip,5);const value=feedbackInput(await readAuxiliaryJson(req));
   // Expired/disabled sessions cannot impersonate their old owner; anonymous is allowed.
   return storage.submitFeedback(service.me(token),value);
  }
  if(admin){
   if(p==='/api/admin/auxiliary'&&req.method==='GET')return {feedbackAccess:storage.owner()===account.id};
   if(p.startsWith('/api/admin/feedback'))storage.requireOwner(account);
   if(p==='/api/admin/announcements'){
    if(req.method==='GET')return {items:storage.announcements(paging(url))};
    if(req.method==='POST'){const value=announcementInput(await readAuxiliaryJson(req));return storage.saveAnnouncement(service.requireSession(token,{role:'organizer_admin'}),null,value);}
   }
   const announcement=p.match(/^\/api\/admin\/announcements\/([a-f0-9-]{36})$/);
   if(announcement&&req.method==='POST'){const value=announcementInput(await readAuxiliaryJson(req));return storage.saveAnnouncement(service.requireSession(token,{role:'organizer_admin'}),announcement[1],value);}
   if(p==='/api/admin/feedback'&&req.method==='GET'){const q=paging(url);return {items:storage.feedbackList(account,q.offset,q.limit)};}
   const feedback=p.match(/^\/api\/admin\/feedback\/([a-f0-9-]{36})$/);
   if(feedback&&req.method==='GET')return storage.feedbackDetail(account,feedback[1]);
   if(feedback&&req.method==='POST'){const value=await readAuxiliaryJson(req);fields(value,['status']);if(!['new','read','resolved'].includes(value.status))throw new AuthError(400,'INVALID_STATUS','反馈状态无效');return storage.feedbackStatus(service.requireSession(token,{role:'organizer_admin'}),feedback[1],value.status);}
  }
  throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持的请求方式');
 };
}
