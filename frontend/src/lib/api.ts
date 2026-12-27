/** Thin client. Every write carries the header that proves it came from here. */

export class ApiError extends Error {
  constructor(public status: number, message: string, public kind?: string, public retryAfter?: number) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const form = body instanceof FormData;
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method, signal,
      headers: { "X-MindSearch": "1", ...(body !== undefined && !form ? { "Content-Type": "application/json" } : {}) },
      body: body === undefined ? undefined : form ? body : JSON.stringify(body),
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new ApiError(0, "MindSearch is not responding. Check that it is still running.");
  }
  if (!res.ok) {
    const d = await res.json().catch(() => null);
    const detail = d?.detail;
    throw new ApiError(res.status, typeof detail === "string" ? detail : Array.isArray(detail) ? detail.map((x: any) => x.msg).join("; ") : `The request failed (${res.status})`, d?.kind, d?.retry_after ?? undefined);
  }
  return res.json();
}

export const api = {
  get: <T>(path: string, signal?: AbortSignal) => request<T>("GET", path, undefined, signal),
  post: <T = { ok: boolean }>(path: string, body: unknown = {}, signal?: AbortSignal) => request<T>("POST", path, body, signal),
  put: <T = unknown>(path: string, body: unknown = {}) => request<T>("PUT", path, body),
  patch: <T = unknown>(path: string, body: unknown) => request<T>("PATCH", path, body),
  del: <T = unknown>(path: string) => request<T>("DELETE", path),
};

export const thumb = (id: number) => `/api/files/${id}/thumbnail`;
export const fullImage = (id: number, size = 2400) => `/api/files/${id}/image?size=${size}`;
export const download = (id: number) => `/api/files/${id}/download`;

/** Read a streamed answer, one event at a time. */
export async function stream(path: string, body: unknown, onEvent: (e: any) => void, signal: AbortSignal): Promise<void> {
  const res = await fetch(`/api${path}`, body === null ? { signal } : { method: "POST", signal, headers: { "X-MindSearch": "1", "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok || !res.body) throw new ApiError(res.status, (await res.json().catch(() => null))?.detail ?? "The question could not be sent");
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buf += value;
    let i: number;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 2);
      if (line.startsWith("data: ")) onEvent(JSON.parse(line.slice(6)));
    }
  }
}
