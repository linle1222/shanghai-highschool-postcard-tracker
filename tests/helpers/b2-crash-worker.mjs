// Called only with synthetic paths by the B2 subprocess tests.
import {Coordinator} from '../../lib/operations/coordinator.mjs';
const [file,database,accountId,stage]=process.argv.slice(2);
const c=new Coordinator({file,database,fault:s=>{if(s===stage)process.exit(87);}});
const account={id:accountId,role:'school',school_id:'yg'};
const plan={reason:'Synthetic crash injection',items:[{type:'route',command:{action:'updateCount',cycle:'2026',route:'R1',declaredCount:87}}]};
const proof=c.preview(plan,account,'synthetic-session');
process.stdout.write(JSON.stringify({requestId:proof.requestId})+'\n');
await c.commit({...proof,plan,confirmed:true},()=>account,'synthetic-session');
await c.close();
