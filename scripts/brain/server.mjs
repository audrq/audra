// The brain's local web server: HTTP only. The caller supplies the data functions, the clock and the timers.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ADDRESS = "127.0.0.1";
const PAGE_DIR = fileURLToPath(new URL("../../brain/", import.meta.url));
const CODE_MS = 60_000;
const IDLE_MS = 15 * 60_000;
const STOP_GRACE_MS = 2_000;
// A closed port refuses at once, so only a server that is busy with a large index gets this long.
const ANSWER_MS = 10_000;
const MAX_BODY_BYTES = 1_024;
const MAX_PARAM_CHARS = 500;

const JSON_TYPE = "application/json; charset=utf-8";
const PAGE_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
};
const HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
    "connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

class HttpError extends Error {
  constructor(status, message, headers = {}) {
    super(message);
    this.status = status;
    this.headers = headers;
  }
}

const digest = text => createHash("sha256").update(text).digest();
// timingSafeEqual needs equal lengths, and hashing also hides the length.
const sameSecret = (a, b) => timingSafeEqual(digest(a), digest(b));

// Read once at start, so a request path is only ever a lookup key and never becomes a file path.
function pageRoutes(dir) {
  const routes = new Map();
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const type = PAGE_TYPES[extname(entry.name)];
    if (!type || !entry.isFile()) continue;
    const body = readFileSync(join(dir, entry.name));
    const route = { method: "GET", open: true, run: () => ({ type, body }) };
    routes.set("/" + entry.name, route);
    if (entry.name === "index.html") routes.set("/", route);
  }
  return routes;
}

function oneTimeCodes(now) {
  let codes = [];
  const dropExpired = () => { codes = codes.filter(({ expires }) => now() < expires); };
  return {
    create() {
      dropExpired();
      const code = randomBytes(24).toString("base64url");
      codes.push({ code, expires: now() + CODE_MS });
      return code;
    },
    use(given) {
      dropExpired();
      const index = codes.findIndex(({ code }) => sameSecret(code, given));
      if (index >= 0) codes.splice(index, 1);
      return index >= 0;
    },
  };
}

// The graph covers every note, so build it once per index revision.
function cachedGraph(data) {
  let cached;
  return async () => {
    const revision = await data.revision();
    if (cached?.revision === revision) return cached.body;
    const entry = { revision, body: Promise.resolve(data.graph()).then(graph => JSON.stringify(graph)) };
    cached = entry;
    try {
      return await entry.body;
    } catch (error) {
      if (cached === entry) cached = undefined;
      throw error;
    }
  };
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  try {
    for await (const chunk of req) {
      size += chunk.length;
      // Leaving the loop early would close the socket before the answer, so read on without keeping it.
      if (size <= MAX_BODY_BYTES) chunks.push(chunk);
    }
  } catch {
    throw new HttpError(400, "incomplete request");
  }
  if (size > MAX_BODY_BYTES) throw new HttpError(413, "request too large");
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "invalid JSON");
  }
}

function param(params, name, required = false) {
  const value = params.get(name)?.trim() || undefined;
  if (required && !value) throw new HttpError(400, `${name} is required`);
  if (value?.length > MAX_PARAM_CHARS) throw new HttpError(400, `${name} is too long`);
  return value;
}

function apiRoutes({ data, version, token, codes, touch, stop, onCodeUsed, onError }) {
  const graph = cachedGraph(data);
  const json = value => ({ body: JSON.stringify(value) });
  return new Map([
    ["/api/session", { method: "POST", open: true, async run({ req }) {
      const code = (await readJson(req))?.code;
      if (typeof code !== "string" || !codes.use(code)) throw new HttpError(401, "invalid or expired code");
      touch();
      try {
        onCodeUsed(code);
      } catch (error) {
        onError(error);
      }
      return json({ token });
    } }],
    ["/api/graph", { method: "GET", run: async () => ({ body: await graph() }) }],
    ["/api/note", { method: "GET", async run({ params }) {
      const note = await data.note(param(params, "id", true));
      if (!note) throw new HttpError(404, "note not found");
      return json(note);
    } }],
    ["/api/search", { method: "GET", async run({ params }) {
      const query = param(params, "q", true);
      return json(await data.search(query, { project: param(params, "project"), type: param(params, "type") }));
    } }],
    ["/api/ping", { method: "GET", run: () => json({ version }) }],
    ["/api/code", { method: "POST", run: () => json({ code: codes.create() }) }],
    ["/api/stop", { method: "POST", run({ res }) {
      res.once("close", stop);
      return { ...json({ stopped: true }), headers: { Connection: "close" } };
    } }],
  ]);
}

function send(res, status, { type = JSON_TYPE, body, headers = {} }) {
  res.writeHead(status, { ...HEADERS, "Content-Type": type, "Content-Length": Buffer.byteLength(body), ...headers });
  res.end(body);
}

function requestHandler({ routes, host, token, touch, onError }) {
  async function answer(req, res) {
    // A website that points its own name at this address still sends that name as the host.
    if (req.headers.host !== host) throw new HttpError(403, "wrong host");
    const { origin, authorization = "" } = req.headers;
    if (origin !== undefined && origin !== "http://" + host) throw new HttpError(403, "wrong origin");
    // Match the raw path: URL would resolve ".." and accept other spellings of a route.
    const [path] = req.url.split("?", 1);
    const route = routes.get(path);
    if (!route) throw new HttpError(404, "not found");
    if (req.method !== route.method) throw new HttpError(405, "wrong method", { Allow: route.method });
    if (!route.open) {
      if (!sameSecret(authorization, "Bearer " + token)) throw new HttpError(401, "invalid token");
      touch();
    }
    return route.run({ req, res, params: new URLSearchParams(req.url.slice(path.length)) });
  }

  return async (req, res) => {
    try {
      send(res, 200, await answer(req, res));
    } catch (error) {
      const known = error instanceof HttpError;
      // Unexpected errors can contain private paths, so the page only learns that something failed.
      if (!known) onError(error);
      const body = JSON.stringify({ error: known ? error.message : "internal error" });
      send(res, known ? error.status : 500, { body, headers: known ? error.headers : {} });
    }
  };
}

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, ADDRESS, () => {
      server.off("error", reject);
      resolve(server.address().port);
    });
  });
}

// data: { revision(), graph(), note(id), search(query, { project, type }) }, each sync or async.
// revision() changes whenever the index does; note() gives a falsy value for an unknown ID.
// onCodeUsed(code) runs when a page has traded its code for the token.
// Resolves once the server listens. `closed` resolves after any kind of stop: stop(), /api/stop or idling.
export async function startServer({
  data, version, pageDir = PAGE_DIR, onCodeUsed = () => {},
  now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, onError = console.error,
}) {
  const token = randomBytes(32).toString("base64url");
  const server = createServer();
  const closed = new Promise(resolve => server.once("close", resolve));
  let idleTimer;
  let stopping = false;

  function stop() {
    if (!stopping) {
      stopping = true;
      clearTimer(idleTimer);
      // Let running answers finish, but don't let a stuck connection keep the process alive.
      const graceTimer = setTimer(() => server.closeAllConnections(), STOP_GRACE_MS);
      server.once("close", () => clearTimer(graceTimer));
      server.close();
      server.closeIdleConnections();
    }
    return closed;
  }
  function touch() {
    if (stopping) return;
    clearTimer(idleTimer);
    idleTimer = setTimer(stop, IDLE_MS);
  }

  const routes = new Map([
    ...pageRoutes(pageDir),
    ...apiRoutes({ data, version, token, codes: oneTimeCodes(now), touch, stop, onCodeUsed, onError }),
  ]);
  const port = await listen(server);
  server.on("request", requestHandler({ routes, host: `${ADDRESS}:${port}`, token, touch, onError }));
  touch();
  return { port, token, version, closed, stop };
}

export const pageUrl = (port, code) => `http://${ADDRESS}:${port}/#${code}`;

const ACTIONS = { ping: "GET", code: "POST", stop: "POST" };

// Lets another process use a running server: action is "ping", "code" or "stop".
// Resolves to the answer, or to null if this server isn't there (anymore): the port is closed or something else answers.
// Rejects with code "SERVER_BUSY" if that stays unclear, because the server may still be running.
export function askServer({ port, token }, action, { timeoutMs = ANSWER_MS } = {}) {
  return new Promise((resolve, reject) => {
    const failed = error => {
      // Codes with HPE come from the HTTP parser, so whatever answers there isn't a web server.
      if (error.code === "ECONNREFUSED" || error.code?.startsWith?.("HPE_") || error instanceof SyntaxError) resolve(null);
      else reject(Object.assign(new Error("The brain's server is busy and doesn't answer. Try again in a moment."), { code: "SERVER_BUSY" }));
    };
    const req = request({
      host: ADDRESS, port, path: "/api/" + action, method: ACTIONS[action], agent: false,
      headers: { Authorization: "Bearer " + token }, signal: AbortSignal.timeout(timeoutMs),
    }, async res => {
      try {
        let body = "";
        res.setEncoding("utf8");
        for await (const chunk of res) body += chunk;
        resolve(res.statusCode === 200 ? JSON.parse(body) : null);
      } catch (error) {
        failed(error);
      }
    });
    req.on("error", failed);
    req.end();
  });
}
