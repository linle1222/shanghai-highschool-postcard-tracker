// Reviewed formal-cycle limits. These are not the ordinary allocator's quota.
export const COMPOUND_2026 = Object.freeze({cycle:'2026',maxMembers:1577,maxNewRoutes:1577,previewMs:600000,burnMultiplier:3});
export const COMPOUND_TERMINAL = Object.freeze(['COMMITTED','RETIRED','EXPIRED','ABORTED']);
export const COMPOUND_OCCUPIED = Object.freeze(['ACTIVE','PREPARED','PENDING','UNCERTAIN']);

export function compoundTransitionAllowed(from,to,{recovery=false}={}){
  if(from==='ACTIVE')return ['RETIRED','EXPIRED','PREPARED'].includes(to);
  if(from==='PREPARED')return to==='PENDING'||to==='UNCERTAIN'||recovery&&['ABORTED','COMMITTED'].includes(to);
  if(from==='PENDING')return ['COMMITTED','UNCERTAIN'].includes(to)||recovery&&to==='ABORTED';
  return from==='UNCERTAIN'&&recovery&&['COMMITTED','ABORTED'].includes(to);
}
