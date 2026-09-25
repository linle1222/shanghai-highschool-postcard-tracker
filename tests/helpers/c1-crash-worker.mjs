import {Coordinator} from '../../lib/operations/coordinator.mjs';
const [file,database,id,stage]=process.argv.slice(2),account={id,role:'school',school_id:'yg'};
const c=new Coordinator({file,database,concurrency:'full',fault:s=>{if(s===stage)process.exit(87);}});
const plan={reason:'Synthetic crash',items:[{type:'route',command:{cycle:'2026',action:stage.startsWith('allocator')?'create':'updateCount',...(stage.startsWith('allocator')?{to:'jp'}:{route:'R1'}),declaredCount:5}}]};
const proof=c.preview(plan,account,'session');await c.commit({...proof,plan,confirmed:true},()=>account,'session');await c.close();
