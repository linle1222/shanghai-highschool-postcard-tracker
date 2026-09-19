import {hash} from './plan.mjs';

// Strict global policy, isolated for later dependency-aware design. Never replace
// a preview's base with the latest revision. No-op keeps the persisted sequence.
export function captureVersion(control,state){return {sequence:control.sequence,head:control.head,state:hash(state)};}
export function matchesVersion(preview,current){return hash(preview)===hash(current);}
