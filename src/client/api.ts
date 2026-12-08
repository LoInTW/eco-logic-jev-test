import type { Action, ApiResponse, LevelId, StateView } from '../shared/types';

async function request(path: string, init?: RequestInit): Promise<StateView> {
  const res = await fetch(path, init);
  let body: ApiResponse<StateView>;
  try {
    body = (await res.json()) as ApiResponse<StateView>;
  } catch {
    throw new Error(`Server returned ${res.status} with a non-JSON body.`);
  }
  if (!body.success || !body.data) throw new Error(body.error ?? `Request failed (${res.status}).`);
  return body.data;
}

function post(path: string, payload: unknown): Promise<StateView> {
  return request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export const api = {
  getState: (): Promise<StateView> => request('/api/state'),
  manual: (action: Action): Promise<StateView> => post('/api/action', { mode: 'manual', action }),
  jevStep: (): Promise<StateView> => post('/api/action', { mode: 'jev' }),
  reset: (level?: LevelId): Promise<StateView> => post('/api/reset', level ? { level } : {}),
};
