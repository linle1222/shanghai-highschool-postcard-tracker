// Request-local data adapter. No full-state fallback, projection cache or UI policy.
export function createPublicRouteSource(api,search,initialResult=null){
 let generation=0,pending=false,target=initialResult?(initialResult.id?{id:initialResult.id}:{missing:initialResult.materialized!==false,from:initialResult.from,to:initialResult.to}):null;
 const empty=metadata=>({...metadata,routes:[],projections:{},effectiveDisplay:[]});
 const notFound=e=>e.status===404&&e.code==='ROUTE_NOT_FOUND';
 const byId=id=>api('public/routes/'+encodeURIComponent(id));
 async function load(metadata,selection,initial=false){
  const ticket=++generation;pending=true;
  try{
   let data,result,next=selection;
   if(initial){
    const params=new URLSearchParams(search),linked=params.get('route');
    if(linked){try{data=await byId(linked);}catch(e){if(!notFound(e)&&!(e.status===400&&e.code==='INVALID_COMMAND'))throw e;}}
    // Formal 2026 example pair; explicit queries and subsequent selections retain priority.
    const example={from:'26shyp09',to:'26shpd31'};
    if(!data&&params.size===0&&metadata.cycle==='2026'&&metadata.defaultEligible===true&&
     [example.from,example.to].every(id=>metadata.schools.some(s=>s.id===id))){
     data=await api('public/routes?'+new URLSearchParams({cycle:metadata.cycle,from_school:example.from,to_school:example.to}));
    }
    if(!data&&metadata.defaultRouteId){try{data=await byId(metadata.defaultRouteId);}catch(e){if(!notFound(e))throw e;}}
    result=data?.routes[0]||{from:metadata.schools[0]?.id||'',to:metadata.schools[1]?.id||metadata.schools[0]?.id||''};
    if(!data&&metadata.defaultEligible){data=await api('public/routes?'+new URLSearchParams({cycle:metadata.cycle,from_school:result.from,to_school:result.to}));result=data.routes[0];}
    next=result.id?{id:result.id}:{missing:result.materialized!==false,...result};
   }else if(selection.id){
    try{data=await byId(selection.id);}catch(e){if(!notFound(e))throw e;}
   }else if(selection.missing){
    data=empty(metadata);
   }else{
    const params=new URLSearchParams({cycle:metadata.cycle,from_school:selection.from,to_school:selection.to});
    try{data=await api('public/routes?'+params);}catch(e){if(!notFound(e))throw e;}
    result=data?.routes[0]||{from:selection.from,to:selection.to};next=result.id?{id:result.id}:{missing:result.materialized!==false,...result};
   }
   if(ticket!==generation)return null;
   target=next;return {state:data||empty(metadata),result,initial};
  }catch(e){if(ticket!==generation)return null;throw e;}
  finally{if(ticket===generation)pending=false;}
 }
 return {
  refresh(metadata){if(pending)return Promise.resolve(null);return load(metadata,target,!target);},
  query(metadata,selection){return load(metadata,{...selection});},
  cancel(){generation++;pending=false;}
 };
}
