import http from 'node:http';
import fs from 'node:fs';
import {createServer as createViteServer} from 'vite';
import {seed,apply,publicState,candidates} from './lib/engine.mjs';
import {withReferenceData} from './lib/reference-data.mjs';
import {maintainSchoolRoute} from './lib/route-maintenance.mjs';
const file=new URL('./data/state.json',import.meta.url);
fs.mkdirSync(new URL('./data/',import.meta.url),{recursive:true});
let state=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):seed();
function save(next){fs.writeFileSync(new URL('./data/state.tmp',import.meta.url),JSON.stringify(next,null,2));fs.renameSync(new URL('./data/state.tmp',import.meta.url),file);state=next;}
const enriched=withReferenceData(state);
if(JSON.stringify(enriched)!==JSON.stringify(state)){
  if(fs.existsSync(file))fs.copyFileSync(file,new URL(`./data/backup-reference-${Date.now()}.json`,import.meta.url));
  save(enriched);
}
const vite=await createViteServer({server:{middlewareMode:true},appType:'spa'});
const server=http.createServer(async(req,res)=>{
  if(!req.url.startsWith('/api/'))return vite.middlewares(req,res);
  res.setHeader('Content-Type','application/json; charset=utf-8');res.setHeader('Cache-Control','no-store');
  try{
    if(req.method==='GET'&&req.url==='/api/state'){res.end(JSON.stringify(publicState(state)));return;}
    if(req.method!=='POST')throw Error('不支持的请求');
    const origin=req.headers.origin;if(origin&&origin!==`http://${req.headers.host}`)throw Error('不允许跨站操作');
    let body='';for await(const chunk of req){body+=chunk;if(body.length>100000)throw Error('请求过大');}
    const {command,actor}=JSON.parse(body);
    if((req.url==='/api/preview'||(req.url==='/api/action'&&command?.action==='fact'))){
      if(command?.cycle!==state.cycle)throw Error('活动届次不匹配，请刷新后重试');
      if(command.scope!=='route'&&(command.fromNode===undefined||command.toNode===undefined))throw Error('请通过信件来源与发送至节点录入交接');
    }
    let result;
    if(req.url==='/api/preview')result=candidates(state,command,actor);
    else if(req.url==='/api/route-maintenance'){const maintained=maintainSchoolRoute(state,command,actor);save(maintained.state);result=maintained.result;}
    else if(req.url==='/api/reset'){if(actor!=='admin')throw Error('仅管理员可重置');fs.writeFileSync(new URL(`./data/backup-${Date.now()}.json`,import.meta.url),JSON.stringify(state,null,2));save(seed());result={message:'已重置为初始测试数据；原记录已备份到 data 目录'};}
    else if(req.url==='/api/action'){const next=structuredClone(state);result=apply(next,command,actor);save(next);}
    else throw Error('未知接口');
    res.end(JSON.stringify(result));
  }catch(e){res.statusCode=400;res.end(JSON.stringify({error:e.message}));}
});
server.listen(5173,'127.0.0.1',()=>console.log('Demo: http://127.0.0.1:5173'));
