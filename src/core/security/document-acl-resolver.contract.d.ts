/** CONTRACT_ONLY declaration. No runtime implementation or route registration in Step 2A. */
export type DocumentPermission = "document.list" | "document.read";
export type DocumentClassification = "public" | "internal" | "confidential" | "restricted";
export interface VerifiedDocumentPrincipal {
  readonly subjectId: string;
  readonly tenantId: string;
  readonly role: string;
  readonly classificationClearance: DocumentClassification | null;
  readonly activeMembership: true;
}
export interface DocumentResourceSelector {
  readonly objectId?: string;
  readonly documentId?: string;
}
export interface DocumentAccessDecision {
  readonly allowed: boolean;
  readonly decisionCode: "allowed" | "cross_tenant" | "missing_membership" | "rbac_denied" | "object_membership_denied" | "classification_missing" | "classification_denied" | "missing_grant" | "grant_expired" | "grant_revoked" | "allowlist_denied";
  readonly documentId: string | null;
  readonly classification: DocumentClassification | null;
  readonly redactionRequired: boolean;
}
/** Core implementation must fail closed; this declaration is not executable. */
export interface DocumentAclResolver {
  resolveDocumentAccess(input: {
    principal: VerifiedDocumentPrincipal;
    resource: DocumentResourceSelector;
    permission: DocumentPermission;
    requestId: string;
  }): Promise<DocumentAccessDecision>;
}
