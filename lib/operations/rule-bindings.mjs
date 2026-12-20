import fs from 'node:fs';
import {createHash} from 'node:crypto';

// Reviewed C1 policy manifest, LF-normalized for Windows/Linux checkouts.
// Changes require policy/rule review and an explicit manifest update, never
// automatic regeneration during startup or preview submission.
const expected={
  "lib/production/effective-route.mjs": "109ef347789d726c6391d63ab3c90adac33de2d382e840df865cdfb33f6dd2f7",
  "lib/route-path.mjs": "216a5886f3a6103fdee23a75c2b95dbe632ceb74a83b855faaec3ca9912a117c",
  "lib/engine.mjs": "e725e588f0b568276e6b5a1e98228bbb0bb6dd49975c4e3b792a61b52ba43aed",
  "lib/logistics.mjs": "aae24330bd9b72af66623441043f026195d5e8fa99402a504f19c9ed33acaec7",
  "lib/route-maintenance.mjs": "bf049076801c62c915e31ebe1359b04ab41199ed3c1acac2b06a74e1f91a99f2",
  "lib/operations/plan.mjs": "b1a947fdf1d9a19b71a1cfbbabbb7786d60ff4827e5b74bf0ef14999ef47bd7c",
  "lib/operations/compound-policy.mjs": "60e5924bce6a0d5e9e64fc85a726f273c6c2eef7bb785b189c328887ae96939d",
  "lib/operations/compound-resolver.mjs": "68f654543d8906b98cf2750aeae8308e1a57515845ee7451df4a21575f85eac8",
  "lib/candidate-view.mjs": "3093ec3ad9b73ab3ea2f09aac0aed9d9f4a8fd9dd3bf5e5cb46c636c07f86e83",
  "lib/route-read-scope.mjs": "f10aadf287de9950b249ddc2e89aecb1f32d15e32a532b299ba28717d137b60d",
  "lib/operations/dependency-policy.mjs": "07224ef83574ec479dc8f7836466fcca42f993196aafab47ff6dee9e46780113",
  "lib/operations/validated-delta.mjs": "86c9a73cd85f08f454953cb1a60799ea5eeb96b34d61c0d319e6c1c78d7e5d79",
  "lib/web/application.mjs": "a54adeb1ed88b0ce62b928c8deb79918770760600d4f8c3df315a6cdcb2a3123",
  "src/Workbench.jsx": "79e3b6257f453a9b6722dbc5e13c6f1b4f3b9193f9255349c3b533a637f23d33",
  "src/AdminWorkspace.jsx": "c2fec2346f8ad56b5d73282d076db3ceed4661667cf42f1f20fc27c035cda0b2",
  "src/SchoolOperationReview.jsx": "bdf4cfba4af6e787c39017bddab0f5818b1ee4ee8c87cbe8afa94244ed2b725a"
};
export function assertRuleBindings(){
  for(const [file,digest] of Object.entries(expected)){
    const source=fs.readFileSync(new URL('../../'+file,import.meta.url),'utf8').replaceAll('\r\n','\n');
    if(createHash('sha256').update(source).digest('hex')!==digest)throw Error('C1 rule source version unsupported: '+file);
  }
}
