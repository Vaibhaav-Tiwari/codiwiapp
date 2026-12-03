import * as Y from 'yjs';

export interface CollaborationDocument {
  getDocumentId(): string;
  getWorkspaceId(): string;
  getFilePath(): string;
  applyUpdate(update: Uint8Array): void;
  encodeStateAsUpdate(): Uint8Array;
  onUpdate(callback: (update: Uint8Array) => void): () => void;
  getTextContent(): string;
  setTextContent(content: string): void;
  destroy(): void;
}

export function buildDocumentId(workspaceId: string, filePath: string): string {
  const normalizedPath = filePath.replace(/\\/g, '/').replace(/^\/+/, '');
  return `${workspaceId}:${normalizedPath}`;
}

export class YjsCollaborationDocument implements CollaborationDocument {
  private doc: Y.Doc;
  private text: Y.Text;
  private documentId: string;
  private workspaceId: string;
  private filePath: string;

  constructor(workspaceId: string, filePath: string) {
    this.workspaceId = workspaceId;
    this.filePath = filePath.replace(/\\/g, '/').replace(/^\/+/, '');
    this.documentId = buildDocumentId(workspaceId, filePath);
    this.doc = new Y.Doc();
    this.text = this.doc.getText('content');
  }

  public getDocumentId(): string {
    return this.documentId;
  }

  public getWorkspaceId(): string {
    return this.workspaceId;
  }

  public getFilePath(): string {
    return this.filePath;
  }

  public applyUpdate(update: Uint8Array): void {
    Y.applyUpdate(this.doc, update);
  }

  public encodeStateAsUpdate(): Uint8Array {
    return Y.encodeStateAsUpdate(this.doc);
  }

  public onUpdate(callback: (update: Uint8Array) => void): () => void {
    const handler = (update: Uint8Array) => {
      callback(update);
    };
    this.doc.on('update', handler);
    return () => {
      this.doc.off('update', handler);
    };
  }

  public getTextContent(): string {
    return this.text.toString();
  }

  public setTextContent(content: string): void {
    this.doc.transact(() => {
      this.text.delete(0, this.text.length);
      this.text.insert(0, content);
    });
  }

  public destroy(): void {
    this.doc.destroy();
  }
}
