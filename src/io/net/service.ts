// Web services: a project declares { method, path, program } entries. The router maps a request (query
// string, path parameters and JSON body) to a program's inputs and sends its outputs back as JSON.
// The router knows nothing about the engine: the caller passes runProgram.
import http from 'node:http';
import { decodeValue, encodeValue, isLoopback, tokenEquals } from './codec';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
export interface ServiceDecl { method: HttpMethod; path: string; program: string }
export type RunProgram = (program: string, inputs: Record<string, unknown>) => Promise<Record<string, unknown>>;
export interface ServiceRequest { method: string; path: string; query?: Record<string, string>; body?: unknown }
export interface ServiceResponse { status: number; body: unknown; headers?: Record<string, string> }

const MAX_BODY = 1024 * 1024;

function splitPath(p: string): string[] {
  return p.split('/').filter(Boolean);
}

function matchPath(pattern: string, actual: string): Record<string, string> | null {
  const a = splitPath(pattern);
  const b = splitPath(actual);
  if (a.length !== b.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith(':')) {
      try {
        params[a[i].slice(1)] = decodeURIComponent(b[i]);
      } catch {
        return null;
      }
    } else if (a[i] !== b[i]) return null;
  }
  return params;
}

/** Checks the declarations: a known method, a path that starts with "/", a program name, no duplicates. */
export function validateServices(services: ServiceDecl[]): string[] {
  const errs: string[] = [];
  const seen = new Set<string>();
  for (const s of services) {
    const m = String(s.method).toUpperCase();
    if (!['GET', 'POST', 'PUT', 'DELETE', 'PATCH'].includes(m)) errs.push(`Service ${s.method} ${s.path}: method must be GET, POST, PUT, DELETE or PATCH.`);
    if (!s.path.startsWith('/')) errs.push(`Service path "${s.path}" must start with "/".`);
    if (!s.program) errs.push(`Service ${s.method} ${s.path} has no program.`);
    const key = `${m} ${s.path}`;
    if (seen.has(key)) errs.push(`Service ${key} is declared twice.`);
    seen.add(key);
  }
  return errs;
}

/**
 * Inputs are the path parameters, then the query string (values stay text), then the JSON body, which wins
 * on a clash. A body must be a JSON object. 404 for an unknown path, 405 for a known path with another
 * method, 400 for a bad body, 500 with the message when the program fails.
 */
export function createServiceRouter(services: ServiceDecl[], runProgram: RunProgram): (req: ServiceRequest) => Promise<ServiceResponse> {
  const problems = validateServices(services);
  if (problems.length) throw new Error(problems.join(' '));
  return async (req) => {
    const method = req.method.toUpperCase();
    const path = req.path.length > 1 ? req.path.replace(/\/+$/, '') : req.path;
    let allowed: string[] = [];
    for (const s of services) {
      const params = matchPath(s.path, path);
      if (!params) continue;
      if (s.method.toUpperCase() !== method) {
        allowed.push(s.method.toUpperCase());
        continue;
      }
      let body: Record<string, unknown> = {};
      if (req.body !== undefined && req.body !== null) {
        if (typeof req.body !== 'object' || Array.isArray(req.body)) return { status: 400, body: { error: 'The request body must be a JSON object that maps input names to values.' } };
        body = req.body as Record<string, unknown>;
      }
      try {
        const outputs = await runProgram(s.program, { ...params, ...(req.query ?? {}), ...body });
        return { status: 200, body: outputs };
      } catch (e) {
        return { status: 500, body: { error: e instanceof Error ? e.message : String(e) } };
      }
    }
    if (allowed.length) {
      allowed = [...new Set(allowed)];
      return { status: 405, body: { error: `${method} is not allowed here. Use ${allowed.join(' or ')}.` }, headers: { Allow: allowed.join(', ') } };
    }
    return { status: 404, body: { error: `No service at ${path}.` } };
  };
}

export interface WebServiceOptions {
  host?: string;     // default 127.0.0.1
  port?: number;     // default 0
  lan?: boolean;     // listen on 0.0.0.0 unless host says otherwise. Needs a token.
  token?: string;    // Authorization: Bearer <token> or X-Token. Required for LAN.
}

export interface WebServiceHandle {
  url: string; port: number; host: string;
  /** Set when the service is reachable from other machines. The UI shows it as a banner. */
  banner?: string;
  close(): Promise<void>;
}

/** Serves the services over HTTP. Nothing listens until this is called. */
export async function startWebService(services: ServiceDecl[], runProgram: RunProgram, opts: WebServiceOptions = {}): Promise<WebServiceHandle> {
  const host = opts.host ?? (opts.lan ? '0.0.0.0' : '127.0.0.1');
  const lan = !isLoopback(host);
  if (lan && !opts.token) throw new Error('Serving on the network needs a token. Set one first.');
  const route = createServiceRouter(services, runProgram);
  const sockets = new Set<import('node:net').Socket>();

  const server = http.createServer((req, res) => {
    const reply = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      const text = encodeValue(body);
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(text), ...headers });
      res.end(text);
    };
    if (!lan) {
      // Blocks DNS rebinding: a web page cannot reach a local service under another name.
      const h = String(req.headers.host ?? '').replace(/:\d+$/, '').toLowerCase();
      if (!isLoopback(h)) return reply(403, { error: 'Host not allowed.' });
    }
    if (opts.token) {
      const auth = String(req.headers.authorization ?? '');
      const given = auth.startsWith('Bearer ') ? auth.slice(7) : String(req.headers['x-token'] ?? '');
      if (!tokenEquals(given, opts.token)) return reply(401, { error: 'Missing or wrong token.' }, { 'WWW-Authenticate': 'Bearer' });
    }
    const url = new URL(req.url ?? '/', 'http://local');
    const chunks: Buffer[] = [];
    let size = 0;
    let tooBig = false;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) tooBig = true;
      else chunks.push(c);
    });
    req.on('end', async () => {
      if (tooBig) return reply(413, { error: `The request body is larger than ${MAX_BODY} bytes.` });
      let body: unknown;
      const text = Buffer.concat(chunks).toString('utf8');
      if (text.trim()) {
        try {
          body = decodeValue(text);
        } catch {
          return reply(400, { error: 'The request body is not valid JSON.' });
        }
      }
      const out = await route({ method: req.method ?? 'GET', path: url.pathname, query: Object.fromEntries(url.searchParams), body });
      reply(out.status, out.body, out.headers);
    });
  });
  server.on('connection', (s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', (e) => reject(new Error(`Cannot start the web service on ${host}: ${e.message}`)));
    server.listen(opts.port ?? 0, host, resolve);
  });
  const addr = server.address() as import('node:net').AddressInfo;
  const shown = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
  return {
    url: `http://${shown}:${addr.port}`,
    port: addr.port,
    host,
    banner: lan ? `Web service is open to the network on port ${addr.port}. Anyone with the token can run these programs.` : undefined,
    close: () => new Promise<void>((r) => {
      for (const s of sockets) s.destroy();
      server.close(() => r());
    }),
  };
}
