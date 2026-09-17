import React,{useState} from 'react';
import {deriveSchoolDashboard,dashboardFilters,matchesDashboardFilter} from './derive-school-dashboard.mjs';

function RouteSection({title,rows,perspective}){
  const options=dashboardFilters[perspective];
  const [filter,setFilter]=useState(options[0][0]);
  const visible=rows.filter(r=>matchesDashboardFilter(r,filter));
  return <section className="school-route-section" aria-label={title}>
    <div className="school-section-heading"><h2>{title}</h2><span>{new Set(rows.map(r=>r.routeId)).size} 条邮路 · {rows.length} 个邮路批次{perspective==='sorting'?'（仅待办及需关注）':''}</span></div>
    {perspective==='sorting'&&<p className="school-section-note">只列当前轮到本分拣角色的工作及已有冲突，不列已交出、已完成或尚未轮到本校的邮路。</p>}
    <div className="school-filters" aria-label={`${title}分类筛选`}>
      {options.map(([key,label])=><button type="button" key={key} aria-pressed={filter===key} onClick={()=>setFilter(key)}>{label} <strong>{rows.filter(r=>matchesDashboardFilter(r,key)).length}</strong></button>)}
    </div>
    <RouteList rows={visible} empty={perspective==='sorting'?'当前分类下暂无待办或需关注邮路。':'当前分类下暂无邮路。'}/>
  </section>;
}

function RouteList({rows,empty='当前分类下暂无邮路。'}){
  return !rows.length?<p className="school-empty">{empty}</p>:<ul className="school-route-list">{rows.map(r=><li key={`${r.routeId}:${r.batch}`}>
      <div><h3>{r.fromName} → {r.toName}</h3><p>{r.currentLabel}</p><small>批次：{r.batch} · 展示分组：{r.group.label}</small>
        {r.action&&<p className="school-next-action">本校待办：{r.action.label}</p>}
        {r.group.key==='attention'&&<small>已有记录冲突，请核对交接记录。</small>}
        <small>最近进度依据录入时间：{r.latestEvidenceAt?new Date(r.latestEvidenceAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'}):'暂无有效记录'}</small>
        {r.hasInference&&<small>含系统推断，仅供参考</small>}{r.inactive&&<small>登记已停用 · 历史进度保留</small>}
      </div><a href={`/?route=${encodeURIComponent(r.routeId)}`} target="_blank" rel="noreferrer" aria-label={`查看邮路：${r.fromName}至${r.toName}，${r.batch}（新标签页）`}>查看邮路</a>
    </li>)}</ul>;
}

function SchoolSummary({view}){
  const [selected,setSelected]=useState(null);
  const active=view.summary.find(x=>x.key===selected);
  const ids=new Set(active?.routeIds||[]);
  const button=item=><button type="button" key={item.key} aria-pressed={selected===item.key} onClick={()=>setSelected(selected===item.key?null:item.key)}><span>{item.label}</span><strong>{item.count}</strong></button>;
  return <section className="school-summary" aria-label="全校摘要">
    <div className="school-summary-metrics">{view.summary.slice(0,5).map(button)}</div>
    <div className="school-summary-extra">{view.summary.slice(5).filter(x=>x.key==='unknown'||x.count>0).map(button)}<span>按邮路去重，点击数字查看清单</span></div>
    <p className="school-section-note">多批次按需关注、待本校处理、流转中优先归类；全部批次完成才计已完成。停用登记仅计入相关邮路总数。</p>
    {active&&<div className="school-summary-detail" aria-label="摘要邮路清单">
      <div className="school-section-heading"><h2>{active.label} · {active.count} 条</h2><button type="button" className="school-close-summary" onClick={()=>setSelected(null)}>收起清单</button></div>
      <p className="school-section-note">以下保留所选邮路的各批次明细，不重复计算邮路总数。</p>
      <RouteList rows={view.related.filter(r=>ids.has(r.routeId))}/>
    </div>}
  </section>;
}

export default function SchoolDashboard({s,actor}){
  const view=deriveSchoolDashboard(s,actor);
  if(!view.school)return <p className="notice">请选择学校模拟身份查看本校概览。</p>;
  return <div className="school-dashboard"><h1>本校邮路概览</h1>
    <p className="muted">{view.school.name} · {s.cycle} 届</p>
    <SchoolSummary view={view}/>
    <p className="school-note">待办仅提示当前角色的下一步操作，接收前仍须核对实物。起寄待办不代表已发出；暂无进度和系统推断均不等于异常。以下按批次展示已有进度，不代替交接确认。</p>
    <RouteSection title="本校寄出" rows={view.outgoing} perspective="outgoing"/>
    <RouteSection title="寄往本校" rows={view.incoming} perspective="incoming"/>
    {view.isHub&&<RouteSection title="分拣工作" rows={view.sorting} perspective="sorting"/>}
    <small>同一邮路可能同时出现在本校寄出、寄往本校或分拣工作区域，统计不相加。</small>
  </div>;
}
