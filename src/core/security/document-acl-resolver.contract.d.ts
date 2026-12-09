/**
 * CONTRACT_ONLY interface. No server implementation is introduced in Step 2A.
 * Core derives tenant/actor from a verified JWT (aud=dumich-core); callers
 * cannot supply trusted tenant, role, membership or clearance claims.
 */
export type DocumentPermission = "document.list" | "document.read";
export type DocumentClassification =
  | "public" | "internal" | "confidential" | "restricted";

export interface DocumentAclRequest {
  permission: DocumentPermission;
  documentId?: string;
  objectId?: string;
  requestedClassification?: DocumentClassification;
}

export interface DocumentAclDecision {
  allowed: boolean;
  httpStatus: 200 | 403 | 404;
  reasonCode:
    | "DOCUMENT_LIST_ALLOWED"
    | "DOCUMENT_READ_ALLOWED"
    | "DOCUMENT_ACCESS_DENIED"
    | "DOCUMENT_NOT_FOUND_OR_NOT_ACCESSIBLE";
  classification?: DocumentClassification;
  documentId?: string;
}

/**
 * Required decision inputs: verified tenant/actor, active tenant membership,
 * RBAC permission, object membership where applicable, actor classification
 * clearance, and an active explicit grant OR bounded Core allowlist entry.
 * Missing classification and missing ACL are deny. Classification comparison
 * uses public=0 < internal=1 < confidential=2 < restricted=3.
 * Cross-tenant document reads return the same 404/reason as inaccessible or
 * absent documents to prevent resource enumeration.
 */
export interface DocumentAclResolver {
  resolveDocumentAccess(
    request: DocumentAclRequest
  ): Promise<DocumentAclDecision>;
}
