import React from 'react';

// Read-only presentation. Never feeds the dashboard, candidates, or actions.
export default function EffectiveDisplay({s,route}){
  const rows=(s.effectiveDisplay||[]).filter(x=>!route||x.route===route);
  if(s.displayVerified===false)return <p className="notice" role="status">进度待核实：当前记录尚未完成一致性核验。以下系统记录仅供查阅，不能视为已重新核实。</p>;
  if(!rows.length)return null;
  return <section className="notice" aria-label="管理员展示调整"><h3>人工核实的展示进度</h3>{rows.map(x=><p key={x.route+':'+x.batch}>{!route&&<a href={'/?route='+encodeURIComponent(x.route)}>{x.route} · </a>}逻辑批次「{x.batch}」：{x.label}<small>{x.state==='active'?'管理员人工调整，非学校真实签收记录':x.state==='revoked'?'恢复当前系统计算结果':'历史人工结论待复核，不作为已核实结论'} · {x.confirmedAt}</small></p>)}<small>人工展示不改变系统流转记录、实际待办或交接权限。同名逻辑批次不区分多次独立物理运输。</small></section>;
}
