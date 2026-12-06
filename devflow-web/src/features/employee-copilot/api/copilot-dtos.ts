export type TicketFields = {
  type: "SOFTWARE_SUPPORT" | "APPLICATION_ACCESS" | "DEVICE_PROVISIONING";
  title: string;
  description: string;
  service?: string;
  environment?: string;
  impact?: string;
  expected?: string;
  actual?: string;
  firstObservedAt?: string;
};
export type Citation = {
  id: string;
  kind: "knowledge" | "ticket";
  title: string;
  excerpt?: string;
  sourceId?: string;
  sourceVersion?: string;
  updatedAt?: string;
  documentId?: string;
  documentVersionId?: string;
  chunkId?: string;
  ticketId?: string;
  ticketKey?: string;
  status?: string;
  location?: string;
};
export type Answer = {
  answerMarkdown: string;
  answerKind: string;
  citations: Citation[];
  unverifiedHypotheses?: string[];
  suggestedActions?: string[];
  missingFields?: string[];
  ticketDraftId?: string;
  requiresHumanConfirmation?: boolean;
  executionMode: "LIVE" | "SIMULATED" | "BUSINESS_READ";
};
export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  state: string;
  createdAt: string;
  answer?: Answer | null;
};
export type Run = {
  id: string;
  runId: string;
  conversationId: string;
  messageId: string;
  status: "QUEUED" | "RUNNING" | "COMPLETE" | "FAILED" | "CANCELLED";
  errorCode?: string;
  retryable: boolean;
  answerMessageId?: string;
  traceId: string;
};
export type TicketContext = {
  id: string;
  ticketKey: string;
  title: string;
  status: string;
};
export type Conversation = {
  id: string;
  projectId: string;
  title: string;
  status: "ACTIVE" | "ARCHIVED" | "DELETED";
  contextTicketId?: string | null;
  updatedAt: string;
  createdAt: string;
  messages?: ChatMessage[];
  runs?: Run[];
  ticketContext?: TicketContext | null;
};
export type ConversationPage = {
  items: Conversation[];
  page: { hasMore: boolean; nextCursor?: string | null };
  availability: {
    enabled: boolean;
    providerConfigured: boolean;
    executionMode: string;
  };
};
export type TicketDraft = {
  id: string;
  projectId: string;
  version: number;
  state: "PENDING_USER_CONFIRMATION" | "CONFIRMED" | "EXPIRED" | "DELETED";
  payload: TicketFields;
  expiresAt: string;
  confirmedTicketId?: string;
};
