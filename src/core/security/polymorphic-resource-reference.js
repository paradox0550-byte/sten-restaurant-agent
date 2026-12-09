const RESOURCE_TYPES=Object.freeze(["document","document_version","artifact","memory_fact","task"]);
export class ResourceReferenceError extends Error {
 constructor(code,message){super(message);this.name="ResourceReferenceError";this.code=code;}
}
export async function validatePolymorphicResourceReference(reference,scope,resolvers){
 if(!reference||typeof reference!=="object"||Array.isArray(reference)) throw new ResourceReferenceError("RESOURCE_REFERENCE_INVALID","Reference must be an object");
 const {resource_type,resource_id}=reference;
 if(!RESOURCE_TYPES.includes(resource_type)||typeof resource_id!=="string"||!resource_id.trim()) throw new ResourceReferenceError("RESOURCE_REFERENCE_INVALID","Unsupported resource type or missing resource id");
 if(!scope||typeof scope.tenant_id!=="string"||typeof scope.object_id!=="string") throw new ResourceReferenceError("RESOURCE_SCOPE_REQUIRED","Verified tenant and object scope are required");
 const resolver=resolvers?.[resource_type];
 if(typeof resolver!=="function") throw new ResourceReferenceError("RESOURCE_RESOLVER_MISSING","No allowlisted resolver");
 const record=await resolver({tenant_id:scope.tenant_id,object_id:scope.object_id,resource_id,actor_id:scope.actor_id});
 if(!record) throw new ResourceReferenceError("RESOURCE_REFERENCE_NOT_FOUND","Resource not found in authorized scope");
 if(record.tenant_id!==scope.tenant_id||record.object_id!==scope.object_id) throw new ResourceReferenceError("RESOURCE_REFERENCE_OUT_OF_SCOPE","Resource is outside authorized scope");
 return Object.freeze({resource_type,resource_id,tenant_id:scope.tenant_id,object_id:scope.object_id});
}
export async function validatePolymorphicResourceReferences(refs,scope,resolvers){
 if(!Array.isArray(refs)) throw new ResourceReferenceError("RESOURCE_REFERENCES_INVALID","resource_refs must be an array");
 const out=[]; for(const ref of refs) out.push(await validatePolymorphicResourceReference(ref,scope,resolvers));
 return Object.freeze(out);
}
