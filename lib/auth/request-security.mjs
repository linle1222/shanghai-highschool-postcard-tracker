import {isIP} from 'node:net';
import {AuthError} from './errors.mjs';
import {normalizeIp} from './config.mjs';

const reject=()=>new AuthError(403,'ORIGIN_REJECTED','请求来源或代理配置不匹配');
export function requestContext(req,config){
  const host=req.headers.host;
  if(typeof host!=='string'||host.toLowerCase()!==config.host.toLowerCase())throw reject();
  const peer=normalizeIp(req.socket.remoteAddress),trusted=config.proxies.has(peer);
  let secure=!!req.socket.encrypted,ip=peer;
  if(trusted){
    const proto=req.headers['x-forwarded-proto'];
    if(proto!==undefined){if(!['http','https'].includes(proto))throw reject();secure=proto==='https';}
    const client=req.headers['x-forwarded-for'];
    if(client!==undefined){if(typeof client!=='string'||!isIP(client))throw reject();ip=normalizeIp(client);}
  }
  // X-Forwarded-Host and Forwarded never establish the authority. Unknown proxies are ignored.
  if(config.secure!==secure)throw reject();
  return {ip:ip||'unknown'};
}
export function checkPostOrigin(req,config){
  if(req.headers.origin!==config.origin||req.headers['sec-fetch-site']==='cross-site')throw reject();
  if(typeof req.headers['content-type']!=='string'||!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type']))throw new AuthError(415,'JSON_REQUIRED','请使用 JSON 请求');
}
export async function readJson(req){
  const limit=16384;
  if(Number(req.headers['content-length'])>limit)throw new AuthError(413,'BODY_TOO_LARGE','请求内容过大');
  let size=0;const chunks=[];
  for await(const chunk of req){size+=chunk.length;if(size>limit)throw new AuthError(413,'BODY_TOO_LARGE','请求内容过大');chunks.push(chunk);}
  try{
    const body=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if(!body||typeof body!=='object'||Array.isArray(body))throw Error();return body;
  }catch{throw new AuthError(400,'INVALID_JSON','无效 JSON 请求');}
}
export function fields(body,allowed,required=allowed){
  if(Object.keys(body).some(k=>!allowed.includes(k))||required.some(k=>!Object.hasOwn(body,k)))throw new AuthError(400,'INVALID_FIELDS','请求字段不符合要求');
}
