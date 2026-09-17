import {AuthError} from './errors.mjs';
import {readSessionCookie,sessionCookie} from './sessions.mjs';
import {requestContext,checkPostOrigin,readJson,fields} from './request-security.mjs';
import {WindowLimiter,loginKey} from './rate-limit.mjs';

export function createAuthHandler(service,config,{renderPage=()=>'<h1>SHHS Post 账号</h1>',serveAsset=()=>null,onInternalError=()=>{}}={}){
  const limiter=new WindowLimiter({now:service.now});
  const cookie=(res,token)=>res.setHeader('Set-Cookie',sessionCookie(token,config.secure,service.sessionMs/1000));
  const json=(res,status,data)=>{res.statusCode=status;res.setHeader('Content-Type','application/json; charset=utf-8');res.end(JSON.stringify(data));};
  return async function handle(req,res){
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    try{
      const {ip}=requestContext(req,config);
      if(!req.url.startsWith('/'))throw new AuthError(400,'INVALID_URL','无效请求路径');
      const url=new URL(req.url,config.origin),pathname=url.pathname;
      const token=readSessionCookie(req.headers.cookie,config.secure);
      if(req.method==='POST')checkPostOrigin(req,config);
      const me=service.me(token);
      if(pathname.startsWith('/api/')){
        if(!pathname.startsWith('/api/auth/'))throw new AuthError(404,'NOT_FOUND','Phase A 未接入物流接口');
        if(me?.must_change_password&&!['/api/auth/me','/api/auth/change-password','/api/auth/logout'].includes(pathname))throw new AuthError(403,'PASSWORD_CHANGE_REQUIRED','请先修改临时密码');
        if(req.method==='GET'&&pathname==='/api/auth/me'){json(res,200,{account:me,phase:'A'});return;}
        if(req.method==='POST'&&pathname==='/api/auth/login'){
          limiter.consume('login-ip:'+ip,60);
          const body=await readJson(req);fields(body,['username','password']);
          const key=loginKey(ip,body.username);limiter.consume(key,8);
          const result=await service.login(body.username,body.password,token);limiter.clear(key);
          cookie(res,result.token);json(res,200,{account:result.account});return;
        }
        if(req.method==='POST'&&pathname==='/api/auth/logout'){
          fields(await readJson(req),[]);service.logout(token);cookie(res,null);json(res,200,{message:'已退出登录'});return;
        }
        if(req.method==='POST'&&pathname==='/api/auth/change-password'){
          const account=service.requireSession(token,{allowPasswordChange:true});
          limiter.consume('change:'+account.id,10);
          const body=await readJson(req);fields(body,['current_password','new_password']);
          const result=await service.changePassword(token,body.current_password,body.new_password);
          cookie(res,result.token);json(res,200,{account:result.account,message:'密码已修改'});return;
        }
        if(pathname.startsWith('/api/auth/admin/')){
          const admin=service.requireSession(token,{role:'organizer_admin'});
          if(req.method==='GET'&&pathname==='/api/auth/admin/schools'){json(res,200,{schools:service.schoolOptions(token)});return;}
          if(pathname==='/api/auth/admin/accounts'){
            if(req.method==='GET'){
              if([...url.searchParams.keys()].some(k=>!['school_id','offset','limit'].includes(k)))throw new AuthError(400,'INVALID_FIELDS','无效查询参数');
              json(res,200,service.listAccounts(token,{school_id:url.searchParams.get('school_id')||null,offset:Number(url.searchParams.get('offset')||0),limit:Number(url.searchParams.get('limit')||50)}));return;
            }
            if(req.method==='POST'){
              limiter.consume('admin:'+admin.id,60);const body=await readJson(req);fields(body,['username','school_id']);
              json(res,201,await service.createSchoolAccount(token,body));return;
            }
          }
          const match=pathname.match(/^\/api\/auth\/admin\/accounts\/([a-f0-9-]{36})\/(enabled|reset-password)$/);
          if(match&&req.method==='POST'){
            limiter.consume('admin:'+admin.id,60);const body=await readJson(req);
            if(match[2]==='enabled'){fields(body,['enabled']);json(res,200,service.setEnabled(token,match[1],body.enabled));}
            else{fields(body,[]);json(res,200,await service.resetPassword(token,match[1]));}return;
          }
        }
        throw new AuthError(404,'NOT_FOUND','接口不存在');
      }
      if(req.method!=='GET')throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持的请求方式');
      if(/^\/assets\/[A-Za-z0-9._-]+\.(js|css)$/.test(pathname)){
        const asset=await serveAsset(pathname);if(!asset)throw new AuthError(404,'NOT_FOUND','资源不存在');
        res.setHeader('Content-Type',pathname.endsWith('.css')?'text/css; charset=utf-8':'text/javascript; charset=utf-8');res.end(asset);return;
      }
      const pages=['/login','/change-password','/account','/admin/accounts'];
      let redirect;
      if(pathname==='/')redirect='/login';
      else if(!pages.includes(pathname))throw new AuthError(404,'NOT_FOUND','Phase A 未提供此页面');
      else if(me?.must_change_password&&pathname!=='/change-password')redirect='/change-password';
      else if(!me&&pathname!=='/login')redirect='/login';
      else if(me&&!me.must_change_password&&pathname==='/login')redirect=me.role==='organizer_admin'?'/admin/accounts':'/account';
      else if(pathname==='/admin/accounts')service.requireSession(token,{role:'organizer_admin'});
      if(redirect){res.statusCode=303;res.setHeader('Location',redirect);res.end();return;}
      res.setHeader('Content-Type','text/html; charset=utf-8');res.end(await renderPage());
    }catch(error){
      if(res.headersSent){res.destroy();return;}
      if(error instanceof AuthError){if(error.retryAfter)res.setHeader('Retry-After',String(error.retryAfter));json(res,error.status,{error:error.message,code:error.code});}
      else{onInternalError();json(res,500,{error:'认证服务暂时不可用，请稍后重试',code:'AUTH_INTERNAL_ERROR'});}
    }
  };
}
