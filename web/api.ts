import type { Household } from '../shared/schema.ts';

export class RequestError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
export async function request<T>(path: string, method = 'GET', body?: unknown, options?: Pick<RequestInit, 'signal' | 'headers'>): Promise<T> {
  const audio = body instanceof Blob;
  const headers = new Headers(options?.headers);
  if (body !== undefined) headers.set('Content-Type', audio ? body.type.split(';')[0] : 'application/json');
  const response = await fetch('/api' + path, {
    method, signal: options?.signal, headers,
    body: body === undefined ? undefined : audio ? body : JSON.stringify(body),
  });
  if (!response.ok) {
    const failure = await response.json().catch(() => ({}));
    throw new RequestError(response.status, failure.error || 'Request failed. Please try again.');
  }
  return (response.headers.get('content-type')?.startsWith('audio/') ? await response.blob() : await response.json()) as T;
}
export const messageOf = (error: unknown) => error instanceof Error ? error.message : 'Please try again.';
export type Workspace = { enumerator: { name: string; id: string; day: number }; households: Household[] };
export type Capabilities = { voice: boolean; recording: boolean };
