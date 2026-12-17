export interface AssistantDocumentMemory {
  id: string;
  files: string[];
}

export interface AssistantDocumentState {
  documentMemory?: AssistantDocumentMemory;
}
