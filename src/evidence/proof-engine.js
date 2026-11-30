const stable = (value) => {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  return value;
};
const equal = (a,b) => JSON.stringify(stable(a)) === JSON.stringify(stable(b));

export function verifyProof(proof, registry) {
  const errors = [];
  const nodes = new Map();
  const assumptions = [];
  if (!proof || typeof proof !== "object" || !Array.isArray(proof.nodes)) return {valid:false,status:"invalid",errors:["proof.nodes must be an array"],assumptions:[],conclusion:null};
  for (const node of proof.nodes) {
    if (!node?.id || nodes.has(node.id)) errors.push("Every proof node must have a unique non-empty id");
    else nodes.set(node.id,node);
  }
  const verified = new Set();
  for (const node of proof.nodes) {
    if (!node?.id || !node?.proposition || typeof node.proposition !== "object") { errors.push(`${node?.id ?? "unknown"}: missing id or structured proposition`); continue; }
    if (node.kind === "source_fact") {
      if (!Array.isArray(node.evidence_ids) || !node.evidence_ids.length) { errors.push(`${node.id}: source_fact requires evidence_ids`); continue; }
      if (!node.exact_locator) errors.push(`${node.id}: source_fact requires exact_locator`);
      if (!node.source_excerpt || typeof node.source_excerpt !== "string") errors.push(`${node.id}: source_fact requires source_excerpt`);
      for (const evidenceId of node.evidence_ids) {
        const record = registry?.records?.find(item => item.id === evidenceId);
        if (!record) errors.push(`${node.id}: evidence record not found: ${evidenceId}`);
        else {
          if (!["reviewed","approved"].includes(record.record_status)) errors.push(`${node.id}: evidence is not reviewed: ${evidenceId}`);
          if (record.validity?.status !== "in_force") errors.push(`${node.id}: evidence validity is not confirmed in force: ${evidenceId}`);
          if (!record.source?.url) errors.push(`${node.id}: evidence has no source URL: ${evidenceId}`);
          if (!record.territory?.jurisdictions?.length) errors.push(`${node.id}: evidence has no jurisdiction: ${evidenceId}`);
        }
      }
      verified.add(node.id);
    } else if (node.kind === "assumption") {
      if (!node.basis) errors.push(`${node.id}: assumption requires basis`);
      assumptions.push({id:node.id,proposition:node.proposition,basis:node.basis});
      verified.add(node.id);
    } else if (node.kind === "derived") {
      if (node.rule !== "MODUS_PONENS") { errors.push(`${node.id}: unsupported inference rule ${node.rule}`); continue; }
      if (!Array.isArray(node.premises) || node.premises.length !== 2) { errors.push(`${node.id}: MODUS_PONENS requires exactly two premises`); continue; }
      const [ruleId,factId]=node.premises, ruleNode=nodes.get(ruleId), factNode=nodes.get(factId);
      if (!verified.has(ruleId) || !verified.has(factId) || !ruleNode || !factNode) { errors.push(`${node.id}: premises must exist and precede the derived node`); continue; }
      const implication=ruleNode.proposition;
      if (implication.op!=="implies" || !Array.isArray(implication.args) || implication.args.length!==2) { errors.push(`${node.id}: first premise is not an implication`); continue; }
      if (!equal(implication.args[0],factNode.proposition)) { errors.push(`${node.id}: premise does not match implication antecedent`); continue; }
      if (!equal(implication.args[1],node.proposition)) { errors.push(`${node.id}: conclusion does not match implication consequent`); continue; }
      verified.add(node.id);
    } else errors.push(`${node.id}: unsupported node kind ${node.kind}`);
  }
  const conclusionNode=proof.conclusion_id?nodes.get(proof.conclusion_id):null;
  if (!conclusionNode || !verified.has(proof.conclusion_id)) errors.push("conclusion_id must reference a verified proof node");
  return {valid:errors.length===0,status:errors.length?"invalid":assumptions.length?"conditionally_valid":"valid",errors,assumptions,conclusion:conclusionNode?.proposition??null,evidence_ids:[...new Set(proof.nodes.filter(n=>n.kind==="source_fact").flatMap(n=>n.evidence_ids??[]))]};
}
export function verifyProofSet(proofs,registry) {
  const errors=[],results=[];
  if (!Array.isArray(proofs)) return {valid:false,results:[],errors:["proofs must be an array"]};
  const ids=new Set();
  for (const proof of proofs) {
    if (!proof?.id || ids.has(proof.id)) errors.push("Proof IDs must be unique and non-empty");
    if (proof?.id) ids.add(proof.id);
    const result=verifyProof(proof,registry);
    results.push({id:proof?.id??null,...result});
    errors.push(...result.errors.map(error=>`${proof?.id??"unknown"}: ${error}`));
  }
  return {valid:errors.length===0,results,errors};
}

const CLAIM_STATUSES = new Set(["internal_method","source_review_required","conditional_proof","calculation_test_required","configuration_dependent"]);
export function validateClaimRegister(register, registry, proofResults = []) {
  const errors = [];
  if (!register || typeof register !== "object" || !Array.isArray(register.blocks) || !Array.isArray(register.claims)) return {valid:false,errors:["claim register must contain blocks[] and claims[]"],claimCount:0,blockCount:0};
  const blockIds=new Set(register.blocks.map(block=>block?.id).filter(Boolean)), claimIds=new Set();
  for (const [index,claim] of register.claims.entries()) {
    const prefix=`claims[${index}]`;
    if (!claim?.id || claimIds.has(claim.id)) errors.push(`${prefix}: claim id missing or duplicated`);
    if (claim?.id) claimIds.add(claim.id);
    if (!blockIds.has(claim?.block_id)) errors.push(`${prefix}: unknown block_id`);
    if (!claim?.section || !claim?.statement || !claim?.kind) errors.push(`${prefix}: section, statement and kind are required`);
    if (!CLAIM_STATUSES.has(claim?.status)) errors.push(`${prefix}: unsupported claim status`);
    for (const id of claim?.evidence_ids ?? []) if (!registry?.records?.some(record=>record.id===id)) errors.push(`${prefix}: unknown evidence_id ${id}`);
    for (const id of claim?.source_candidate_ids ?? []) if (!registry?.records?.some(record=>record.id===id)) errors.push(`${prefix}: unknown source_candidate_id ${id}`);
    if (claim?.status==="conditional_proof") {
      const result=proofResults.find(item=>item.id===claim.proof_id);
      if (!result || !result.valid || result.status!=="conditionally_valid") errors.push(`${prefix}: conditional_proof must reference a valid conditionally-valid proof`);
    }
    if (claim?.status==="calculation_test_required" && !claim.test_refs?.length) errors.push(`${prefix}: calculation_test_required needs test_refs`);
    if (claim?.status==="internal_method" && !(claim.evidence_ids?.length || claim.test_refs?.length)) errors.push(`${prefix}: internal_method needs a governance evidence id or test reference`);
  }
  return {valid:errors.length===0,errors,claimCount:register.claims.length,blockCount:register.blocks.length,byStatus:Object.fromEntries([...CLAIM_STATUSES].map(status=>[status,register.claims.filter(claim=>claim.status===status).length]))};
}
