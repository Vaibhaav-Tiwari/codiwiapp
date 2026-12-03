import { CollaborationDocument, YjsCollaborationDocument, buildDocumentId } from './document.js';

export class CRDTDocManager {
  private docs: Map<string, CollaborationDocument> = new Map();

  public getOrCreateDocument(workspaceId: string, filePath: string): CollaborationDocument {
    const docId = buildDocumentId(workspaceId, filePath);
    if (!this.docs.has(docId)) {
      const doc = new YjsCollaborationDocument(workspaceId, filePath);
      this.docs.set(docId, doc);
    }
    return this.docs.get(docId)!;
  }

  public getDocument(workspaceId: string, filePath: string): CollaborationDocument | undefined {
    const docId = buildDocumentId(workspaceId, filePath);
    return this.docs.get(docId);
  }

  public removeDocument(workspaceId: string, filePath: string): void {
    const docId = buildDocumentId(workspaceId, filePath);
    const doc = this.docs.get(docId);
    if (doc) {
      doc.destroy();
      this.docs.delete(docId);
    }
  }

  public clearAll(): void {
    for (const doc of this.docs.values()) {
      doc.destroy();
    }
    this.docs.clear();
  }
}
