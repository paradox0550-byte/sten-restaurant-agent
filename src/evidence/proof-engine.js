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
