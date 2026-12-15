// HTTP client behind the http.* nodes.
export interface HttpRequestOptions {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  url: string;
  headers?: string[];          // "Name: value" lines
  body?: string;
  timeoutMs?: number;          // default 10000
  signal?: AbortSignal;
}
export interface HttpResult { status: number; ok: boolean; body: string; headers: string[] }

export function parseHeaderLines(lines: string[] | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of lines ?? []) {
    if (!line.trim()) continue;
    const i = line.indexOf(':');
    if (i <= 0) throw new Error(`Header "${line}" must look like "Name: value".`);
    out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

export async function httpRequest(o: HttpRequestOptions): Promise<HttpResult> {
  let url: URL;
  try {
    url = new URL(o.url);
  } catch {
    throw new Error(`"${o.url}" is not a valid URL.`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error(`Only http and https URLs are supported, not ${url.protocol}`);
  const timeoutMs = o.timeoutMs ?? 10_000;
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = o.signal ? AbortSignal.any([o.signal, timeout]) : timeout;
  const headers = parseHeaderLines(o.headers);
  if (o.body !== undefined && o.body !== '' && !Object.keys(headers).some((h) => h.toLowerCase() === 'content-type')) headers['Content-Type'] = 'text/plain; charset=utf-8';
  try {
    const res = await fetch(url, { method: o.method, headers, body: o.method === 'GET' || o.method === 'DELETE' ? undefined : o.body, signal, redirect: 'follow' });
    const body = await res.text();
    return { status: res.status, ok: res.ok, body, headers: [...res.headers].map(([k, v]) => `${k}: ${v}`) };
  } catch (e) {
    if (o.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    if (timeout.aborted) throw new Error(`${o.method} ${o.url} did not answer within ${timeoutMs} ms.`);
    const cause = (e as { cause?: { message?: string } }).cause?.message;
    throw new Error(`${o.method} ${o.url} failed: ${cause ?? (e as Error).message}`);
  }
}
