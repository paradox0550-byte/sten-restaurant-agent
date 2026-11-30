import fs from "node:fs";
import {verifyProofSet} from "./proof-engine.js";
const registry=JSON.parse(fs.readFileSync(new URL("../../knowledge/evidence/registry.json",import.meta.url),"utf8"));
const proofs=JSON.parse(fs.readFileSync(new URL("../../knowledge/evidence/proofs.json",import.meta.url),"utf8"));
const result=verifyProofSet(proofs.proofs,registry);
console.log(JSON.stringify(result,null,2));
if(!result.valid) process.exitCode=1;
