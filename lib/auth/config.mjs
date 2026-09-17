import {isIP} from 'node:net';
import path from 'node:path';

export const normalizeIp=ip=>typeof ip==='string'&&ip.startsWith('::ffff:')?ip.slice(7):ip;
export function authConfig(env=process.env){
  if(!env.PUBLIC_ORIGIN)throw Error('必须配置 PUBLIC_ORIGIN');
  const url=new URL(env.PUBLIC_ORIGIN);
  if(!['https:','http:'].includes(url.protocol)||url.origin!==env.PUBLIC_ORIGIN||url.username||url.password)throw Error('PUBLIC_ORIGIN 必须是无路径的完整来源');
  const secure=url.protocol==='https:';
  if(!secure&&(env.NODE_ENV==='production'||env.AUTH_ALLOW_HTTP!=='true'||!['127.0.0.1','localhost','[::1]'].includes(url.hostname)))throw Error('仅显式本地测试允许 HTTP；正式环境必须 HTTPS');
  if(env.NODE_ENV==='production'&&env.DEV_SIMULATION==='true')throw Error('正式环境禁止模拟身份');
  const proxies=(env.TRUSTED_PROXY_IPS||'').split(',').map(s=>normalizeIp(s.trim())).filter(Boolean);
  if(proxies.some(ip=>!isIP(ip)))throw Error('TRUSTED_PROXY_IPS 只接受明确 IP 地址，不接受通配或代理跳数');
  const port=Number(env.AUTH_PORT||5174);
  if(!Number.isInteger(port)||port<1||port>65535)throw Error('AUTH_PORT 无效');
  return {origin:url.origin,host:url.host,secure,proxies:new Set(proxies),port,
    databasePath:path.resolve(env.AUTH_DB_PATH||'data/auth.sqlite'),sessionMs:7*86400000};
}
