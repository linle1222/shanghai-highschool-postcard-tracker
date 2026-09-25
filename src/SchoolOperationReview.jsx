import React,{useEffect,useRef,useState} from 'react';

export function useSchoolReview(api,reload){
  const [draft,setDraft]=useState(null),pending=useRef(null);
  const cancel=()=>{pending.current?.(null);pending.current=null;setDraft(null);};
  useEffect(()=>()=>{pending.current?.(null);},[]);
  const save=(endpoint,command)=>new Promise(resolve=>{pending.current?.(null);pending.current=resolve;setDraft({endpoint,command:structuredClone(command)});});
  const done=async result=>{if(result)await reload();pending.current?.(result);pending.current=null;setDraft(null);};
  return {save,cancel,dialog:draft?<SchoolOperationReview key={JSON.stringify(draft)} draft={draft} api={api} onDone={done}/>:null};
}

function SchoolOperationReview({draft,api,onDone}){
  const [proof,setProof]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const previewRequest=useRef(null);
  async function prepare(){setBusy(true);setError('');previewRequest.current ||= crypto.randomUUID();try{setProof(await api('workbench/operations/preview',{command:draft.command,requestId:previewRequest.current}));}catch(e){setProof(null);setError(e.message);if(e.status===409)previewRequest.current=null;}finally{setBusy(false);}}
  async function submit(){
    setBusy(true);setError('');
    try{const result=await api(draft.endpoint,{command:draft.command,previewToken:proof.previewToken,requestId:proof.requestId,confirmed:true});await onDone(result);}
    catch(e){
      if(!e.status||e.status>=500){try{const receipt=await api('requests/'+proof.requestId);if(receipt.status==='recorded'||receipt.status==='committed'){await onDone(receipt);return;}}catch{}}
      setError(e.message);if(e.status===409){setProof(null);previewRequest.current=null;}
    }finally{setBusy(false);}
  }
  const labels={create:'新增寄出登记',updateCount:'修改申报张数',deactivate:'停用误登记',reactivate:'重新启用登记',retract:'撤销事实',exclude:'排除部分邮路'};
  return <section className="preview" role="region" aria-label="操作确认"><h2>确认：{labels[draft.command.action]}</h2>
    <p>将记录实际账号与操作结果。登记维护不生成物流事实；纠错保留历史并由系统重新计算进度。</p>
    {draft.command.declaredCount!==undefined&&<p>申报张数：{draft.command.declaredCount}</p>}
    {error&&<p role="alert" className="notice">{error}</p>}
    <button className="secondary" disabled={busy} onClick={prepare}>查看本次影响范围</button>
    {proof&&<><p>{proof.changed?'预览已通过，请核对后确认。':'没有数据变更；确认仅记录操作审计。'}</p>{proof.items.map((x,i)=><p key={i}>{x.message}{x.command?.action==='create'&&` · 预留编号 ${x.route.code}（${x.route.id}），取消后不复用`}</p>)}<button disabled={busy} onClick={submit}>{busy?'正在核验…':'确认执行'}</button></>}
    <button className="secondary" disabled={busy} onClick={()=>onDone(null)}>取消</button>
  </section>;
}
