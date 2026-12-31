import { createContext } from 'react';
import { api, type ApiResult } from '../api.js';

export interface Submission {
  id: string;
  actor: string;
  thread: string;
  turn: string;
  at: number;
  expired: boolean;
  sampleTitle?: string;
  status?: 'archived' | 'archiving' | 'unknown' | 'expired';
}
export interface Entry {
  kind: 'submitted' | 'model' | 'finalized';
  at: number;
  text: string | null;
  model?: string;
  request?: string;
  tools?: string[];
  state?: string;
  input?: number;
  output?: number;
  incomplete?: boolean;
}
export interface Filters {
  actor?: string;
  thread?: string;
  from?: number;
  until?: number;
}
export interface Cursor {
  id: string;
  at: number;
}

interface ExtractRequest {
  id: string;
  reason: string;
  model: string;
  material: string;
  confirmed: boolean;
}
export interface ConversationSource {
  demo?: boolean;
  transport?: typeof api;
  search(
    query: Filters & { cursor: Cursor | undefined },
  ): Promise<ApiResult<{ items: Submission[]; more: boolean }>>;
  read(id: string, reason: string): Promise<ApiResult<{ events: Entry[] }>>;
  extract(request: ExtractRequest, signal: AbortSignal): Promise<ApiResult<string>>;
}

export const ConversationContext = createContext<ConversationSource>({
  search: (query) =>
    api('/v1/admin/conversations/search', { method: 'POST', body: JSON.stringify(query) }),
  read: (id, reason) =>
    api('/v1/admin/conversations/read', { method: 'POST', body: JSON.stringify({ id, reason }) }),
  extract: (request, signal) =>
    api('/v1/admin/conversations/extract', {
      method: 'POST',
      signal,
      body: JSON.stringify(request),
    }),
});
