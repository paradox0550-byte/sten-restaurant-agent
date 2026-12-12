import {createCipheriv,createDecipheriv,randomBytes} from "node:crypto";
const aad=({tenantId,objectId,provider,connectionId,keyVersion})=>{
 const parts=[tenantId,objectId,provider,connectionId,keyVersion];
 if(parts.some(v=>typeof v!=="string"||!v||v.length>256))throw Error("Invalid credential scope");
 return Buffer.from(JSON.stringify(parts));
};
export function createCredentialVault({keys,activeVersion}){
 const keyFor=v=>{const k=keys.get(v);if(!Buffer.isBuffer(k)||k.length!==32)throw Error("Vault key unavailable");return k;};
 keyFor(activeVersion);
 return Object.freeze({
 seal(scope,credentials){
 if(!credentials||typeof credentials!=="object"||Array.isArray(credentials)||Object.values(credentials).some(v=>typeof v!=="string"||!v))throw Error("Invalid credentials");
 const plaintext=Buffer.from(JSON.stringify(credentials));if(plaintext.length>16384)throw Error("Credentials too large");
 const iv=randomBytes(12),cipher=createCipheriv("aes-256-gcm",keyFor(activeVersion),iv);
 cipher.setAAD(aad({...scope,keyVersion:activeVersion}));
 try{return {keyVersion:activeVersion,iv:iv.toString("base64"),ciphertext:Buffer.concat([cipher.update(plaintext),cipher.final()]).toString("base64"),tag:cipher.getAuthTag().toString("base64")};}finally{plaintext.fill(0);}
 },
 open(scope,envelope){
 const iv=Buffer.from(envelope.iv,"base64"),tag=Buffer.from(envelope.tag,"base64");
 if(iv.length!==12||tag.length!==16||envelope.ciphertext.length>22000)throw Error("Invalid envelope");
 const d=createDecipheriv("aes-256-gcm",keyFor(envelope.keyVersion),iv);d.setAAD(aad({...scope,keyVersion:envelope.keyVersion}));d.setAuthTag(tag);
 const plaintext=Buffer.concat([d.update(Buffer.from(envelope.ciphertext,"base64")),d.final()]);
 try{return JSON.parse(plaintext.toString("utf8"));}finally{plaintext.fill(0);}
 }
 });
}
