import {randomBytes,createHash} from 'node:crypto';

export const sessionToken=()=>randomBytes(32).toString('base64url');
export const hashToken=token=>typeof token==='string'&&/^[A-Za-z0-9_-]{43}$/.test(token)?createHash('sha256').update(token).digest('hex'):null;
export const cookieName=secure=>secure?'__Host-shhs_session':'shhs_dev_session';
export function readSessionCookie(header,secure){
  if(typeof header!=='string'||header.length>8192)return null;
  const matching=header.split(';').map(s=>s.trim()).filter(s=>s.startsWith(cookieName(secure)+'='));
  if(matching.length!==1)return null;
  const token=matching[0].slice(cookieName(secure).length+1);
  return hashToken(token)?token:null;
}
export function sessionCookie(token,secure,maxAge){
  return `${cookieName(secure)}=${token||''}; Path=/; HttpOnly; SameSite=Lax${secure?'; Secure':''}; Max-Age=${token?Math.floor(maxAge):0}`;
}
