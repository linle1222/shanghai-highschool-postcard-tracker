import fs from 'node:fs';
import {createHash} from 'node:crypto';

// Reviewed C1 policy manifest, LF-normalized for Windows/Linux checkouts.
// Changes require policy/rule review and an explicit manifest update, never
// automatic regeneration during startup or preview submission.
const expected={
  "lib/engine.mjs": "7891ab18dee42399282cf1507cfb4f427f510742e0232cc370f5446aee23d101",
  "lib/logistics.mjs": "5c8ea8aaa879714789fe76d0011c61c5ebab0f0a77df4bb95ff0611f05544773",
  "lib/route-maintenance.mjs": "bf049076801c62c915e31ebe1359b04ab41199ed3c1acac2b06a74e1f91a99f2",
  "lib/operations/plan.mjs": "470f99dab2b6f37cd92adc2b3ba82cc5b6262360c9ea6a92d1be1f360af14e39",
  "lib/operations/dependency-policy.mjs": "07224ef83574ec479dc8f7836466fcca42f993196aafab47ff6dee9e46780113",
  "lib/operations/validated-delta.mjs": "86c9a73cd85f08f454953cb1a60799ea5eeb96b34d61c0d319e6c1c78d7e5d79",
  "lib/web/application.mjs": "a2a897ac3592d557fa460b3cd518747f9d41b574a25b37590d95471d4dedc0a0",
  "src/Workbench.jsx": "79e3b6257f453a9b6722dbc5e13c6f1b4f3b9193f9255349c3b533a637f23d33",
  "src/AdminWorkspace.jsx": "4e9b92475c22031fa508ded9121b2bf229439eb231c1cbbe38b03b1ed043df12",
  "src/SchoolOperationReview.jsx": "bdf4cfba4af6e787c39017bddab0f5818b1ee4ee8c87cbe8afa94244ed2b725a"
};
export function assertRuleBindings(){
  for(const [file,digest] of Object.entries(expected)){
    const source=fs.readFileSync(new URL('../../'+file,import.meta.url),'utf8').replaceAll('\r\n','\n');
    if(createHash('sha256').update(source).digest('hex')!==digest)throw Error('C1 rule source version unsupported: '+file);
  }
}
