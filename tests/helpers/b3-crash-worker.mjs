import {Coordinator} from '../../lib/operations/coordinator.mjs';
const [file,database,id,stage,kind]=process.argv.slice(2);
const account={id,role:'organizer_admin'},c=new Coordinator({file,database,fault:s=>{if(s===stage)process.exit(87);}});
const item=kind==='display'?{type:'override',command:{action:'replace',cycle:'2026',scope:'batch',targets:[{route:'R1',batch:'首批',stage:4}]}}:{type:'fact',businessSchool:'yg',command:{action:'fact',cycle:'2026',scope:'route',route:'R1',index:0,kind:'send',batch:'首批',occurred_at:'2026-09-19'}};
const plan={reason:'Synthetic crash test',evidence:'Synthetic evidence',items:[item]},proof=c.preview(plan,account,'test');
process.stdout.write(JSON.stringify({requestId:proof.requestId})+'\n');
await c.commit({...proof,plan,confirmed:true},()=>account,'test');await c.close();
