import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {verifyProof,verifyProofSet} from "../src/evidence/proof-engine.js";
const registry=JSON.parse(fs.readFileSync(new URL("../knowledge/evidence/registry.json",import.meta.url),"utf8"));
const proofSet=JSON.parse(fs.readFileSync(new URL("../knowledge/evidence/proofs.json",import.meta.url),"utf8"));
test("official-source theorem is logically valid but remains conditional on site scope",()=>{const r=verifyProofSet(proofSet.proofs,registry);assert.equal(r.valid,true,r.errors.join("\n"));assert.equal(r.results[0].status,"conditionally_valid");assert.deepEqual(r.results[0].evidence_ids,["law.ru.trts-021-2011"]);});
test("modus ponens rejects a premise that does not match the antecedent",()=>{const p=structuredClone(proofSet.proofs[0]);p.nodes[1].proposition={atom:"unrelated_fact"};const r=verifyProof(p,registry);assert.equal(r.valid,false);assert.ok(r.errors.some(x=>x.includes("premise does not match implication antecedent")));});
test("unreviewed or unverified source cannot support a source fact",()=>{const p=structuredClone(proofSet.proofs[0]),copy=structuredClone(registry);copy.records.find(x=>x.id==="law.ru.trts-021-2011").record_status="draft";const r=verifyProof(p,copy);assert.equal(r.valid,false);assert.ok(r.errors.some(x=>x.includes("evidence is not reviewed")));});
test("theorem cannot be marked valid when the conclusion node is missing",()=>{const p=structuredClone(proofSet.proofs[0]);p.conclusion_id="missing-node";assert.equal(verifyProof(p,registry).valid,false);});
test("source fact requires an exact legal locator",()=>{const p=structuredClone(proofSet.proofs[0]);p.nodes[0].exact_locator="";const r=verifyProof(p,registry);assert.equal(r.valid,false);assert.ok(r.errors.some(x=>x.includes("requires exact_locator")));});

test("source fact requires the official source excerpt, not only a URL",()=>{const p=structuredClone(proofSet.proofs[0]);delete p.nodes[0].source_excerpt;const r=verifyProof(p,registry);assert.equal(r.valid,false);assert.ok(r.errors.some(x=>x.includes("requires source_excerpt")));});
