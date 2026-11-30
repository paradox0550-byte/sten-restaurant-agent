import fs from "node:fs";
import {verifyProofSet,validateClaimRegister} from "./proof-engine.js";
const registry=JSON.parse(fs.readFileSync(new URL("../../knowledge/evidence/registry.json",import.meta.url),"utf8"));
const proofs=JSON.parse(fs.readFileSync(new URL("../../knowledge/evidence/proofs.json",import.meta.url),"utf8"));
const claims=JSON.parse(fs.readFileSync(new URL("../../knowledge/evidence/claims.json",import.meta.url),"utf8"));
const result=verifyProofSet(proofs.proofs,registry);
const claimResult=validateClaimRegister(claims,registry,result.results);
console.log(JSON.stringify({proofs:result,claims:claimResult},null,2));
if(!result.valid || !claimResult.valid) process.exitCode=1;
