// A tiny in-memory stand-in for dsh-api and for UserAuth's REST API.
// It exists so the portal can be developed and smoke-tested without a
// cluster; nothing here is ever deployed. Zero dependencies on purpose.
//
//   node mock/server.mjs            # listens on MOCK_PORT (default 4000)
//
// Implements the dsh-api contract the portal codes against:
//   GET    /api/v1/limits
//   GET    /api/v1/default-plugins
//   GET    /api/v1/servers
//   POST   /api/v1/servers                 202 provisioning (+ one-time admin_password) | 409 taken
//                                          | 409 { detail, server } another create still provisioning
//                                          | 403 at cap | 422 invalid
//                                          provisioning → waking → awake by itself over MOCK_PROVISION_MS
//   GET    /api/v1/servers/{name}
//   POST   /api/v1/servers/{name}/wake     202 (asleep/failed/stopped → waking; otherwise a no-op)
//   DELETE /api/v1/servers/{name}          204 | 409 players online (unless ?force=true)
//   GET    /api/v1/catalog                 the Dan's Plugins catalog (public) | 503 selection switched off
//   GET    /api/v1/servers/{name}/plugins  { server, state, players_online, pending, plugins } | 503 switched off
//   PUT    /api/v1/servers/{name}/plugins/{slug}     adds it and what it requires → { added, ...view }
//                                          | 404 not in the catalog | 409 the server is being created
//   DELETE /api/v1/servers/{name}/plugins/{slug}     → { removed, unused_dependencies, ...view }
//                                          | 404 not installed | 409 { detail, required_by }
//   POST   /api/v1/servers/{name}/plugins/apply      { confirm_players } → 202 { applies: next_start | restarting }
//                                          | 409 { detail, players_online } unless confirmed | 409 busy
//          A server "starts" with its selection on create, on wake and on a restarting apply; until
//          then the view says pending and the new plugins' status is "pending".
//   GET    /api/v1/servers/{name}/exports  { exports } newest first | 503 world export switched off (RFC 0021)
//   POST   /api/v1/servers/{name}/exports  { area? } → 202 queued, then running (copying → exporting →
//                                          packaging) → ready over MOCK_EXPORT_MS | 409 one already running
//                                          | 409 the server is being created | 422 area over 512 × 512
//                                          | 429 { detail, retry_after } after 5 in a day
//   GET    /api/v1/servers/{name}/exports/{id}            one export
//   DELETE /api/v1/servers/{name}/exports/{id}            204 | 409 while queued/running
//   GET    /api/v1/servers/{name}/exports/{id}/preview/{file}  a real usd-web tile set (mock/fixtures/
//                                          world-export/preview, from the exporter's 26.3 fixture world)
//   POST   /api/v1/servers/{name}/exports/{id}/link       { url, expires_at } → GET /mock/download/{token}
//                                          serves a small zip with no session, as the signed link does
//   GET    /api/v1/servers/{name}/thumbnail   the world thumbnail (RFC 0034) | 404 none yet | 503 switched off
//   POST   /api/v1/servers/{name}/thumbnail   202 queued, then running → ready over MOCK_THUMBNAIL_MS
//                                          | 409 one being drawn / server being created | 429 after 3 a day
//   GET    /api/v1/servers/{name}/thumbnail/{thumb.webp|poster.png}  a real Strata turntable of the
//                                          exporter's 26.3 fixture world (mock/fixtures/world-thumbnail),
//                                          ETag + 304 on If-None-Match
//   GET    /api/v1/me                      { username, is_admin }  (admin when the username is "admin")
//   POST   /api/v1/feedback                201 | 422 message missing/too long | 429 more than 10 an hour
//   GET    /api/v1/feedback?status=new|read|all   admin only (403), newest first
//   PATCH  /api/v1/feedback/{id}           { status: "read" | "new" }  admin only (403) | 404
// plus a fake UserAuth (the same REST shape as the real one, in memory):
//   POST   /userauth/register              201 | 400 rules | 409 taken
//   POST   /userauth/login                 200 { token, tokenType, expiresAt, refreshToken } | 401
//   GET    /userauth/session/validate      200 | 401
//   POST   /userauth/logout                204, revokes the bearer
//   POST   /userauth/password              { currentPassword, newPassword } → 204 and every other session
//          (USERAUTH_CHANGE_PASSWORD_PATH)  of the account is revoked | 401 wrong current | 400 policy / same
// and test-only controls:
//   POST   /mock/servers/{name}/state      { state, players_online } (simulate a player joining; stops the
//                                          automatic provisioning/wake progression for that server)
//   POST   /mock/servers/{name}/advance    one step now: provisioning → waking → awake
//   POST   /mock/servers/{name}/cluster-error  { detail } makes wake and delete on that server answer
//                                          502 { detail } (what dsh-api's ClusterError handler sends) until
//                                          { detail: null } or a reset
//   POST   /mock/plugins                   { enabled } switches plugin selection on (the default) or off,
//                                          as DSH_PLUGIN_SELECTION does; it starts off when
//                                          MOCK_PLUGIN_SELECTION=false
//   POST   /mock/world-export              { enabled, outcome? } switches world export on or off, as
//                                          DSH_WORLD_EXPORT does (off unless MOCK_WORLD_EXPORT=1), and sets
//                                          how the next exports finish: { snapshot } or { error }
//   POST   /mock/thumbnails                { mode, outcome? } sets DSH_WORLD_THUMBNAILS ("off" unless
//                                          MOCK_THUMBNAILS=manual) and how the next runs finish: {} or { error }
//   POST   /mock/arbor                     { enabled } switches Arbor (RFC 0045) on or off, as DSH_ARBOR does
//                                          (off unless MOCK_ARBOR=1). On: GET /v1/arbor/catalogue answers (the
//                                          portal reads the flag from that), POST /api/v1/servers takes
//                                          server_type + arbor_mods [{id,url,sha256}], servers carry the Arbor
//                                          fields. Off: none of that; the routes below answer 404.
//   GET    /v1/arbor/catalogue             the mod catalogue (dsh-api's view of Arborworks/catalogue; public)
//   GET    /api/v1/servers/{name}/live     { server, server_type, game_version, link_enabled, shared_enabled,
//                                          events_webhook: {set, hint}, fresh, status } (Arbor servers; the
//                                          status is fresh only while the server is awake and dsh-link on)
//   PUT    /api/v1/servers/{name}/link     { link_enabled?, shared_enabled?, events_webhook_url? (null removes) }
//                                          -> the live view | 409 shared needs link | 422 not a Discord webhook
//   DELETE /v1/link/players/{uuid}         200 {} | 422 not a UUID  (tenant token; deletes shared data)
//   POST   /mock/limits                    { servers_per_tenant, ... } overrides what GET /api/v1/limits
//                                          answers (and the cap it enforces) until a reset
//   GET    /mock/api-calls                 { count } of requests to /api/v1/* so far, to show a route
//                                          reaches no further than the portal
//   POST   /mock/reset                     also restores plugin selection to MOCK_PLUGIN_SELECTION,
//                                          Arbor to MOCK_ARBOR, world export to MOCK_WORLD_EXPORT,
//                                          thumbnails to MOCK_THUMBNAILS
//                                          (thumbnail_mode is one of the limits), the limits, and how the
//                                          next exports and thumbnail runs finish
//   POST   /mock/feedback/reset            clear feedback and the rate-limit counters only
import http from "node:http";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PORT = Number(process.env.MOCK_PORT || 4000);
const WAKE_MS = Number(process.env.MOCK_WAKE_MS || 3000);
// A fresh server spends half of this provisioning and half waking before it is awake.
const PROVISION_MS = Number(process.env.MOCK_PROVISION_MS || 6000);
// Read as the portal reads it (src/lib/config.ts): a value without its leading slash gets one.
const CHANGE_PASSWORD_PATH = ((value) => (value.startsWith("/") ? value : `/${value}`))(
  process.env.USERAUTH_CHANGE_PASSWORD_PATH?.trim() || "/password",
);
const NAME_RE = /^[a-z][a-z0-9-]{1,30}$/;
const ADMIN_USERNAME = "admin";
const FEEDBACK_MAX_LENGTH = 4000;
const FEEDBACK_PER_HOUR = 10;
const HOUR_MS = 60 * 60 * 1000;

const LIMITS = {
  servers_per_tenant: 1,
  heap_gb: 3.0,
  memory_limit_gib: 3.5,
  world_quota_gib: 5.0,
  idle_minutes: 20,
  max_awake_servers: 12,
  max_registered_servers: 40,
  archive_after_days: 60,
  backup_retention_days: 14,
  minecraft_version: "26.2",
  export_default_size: 256,
  export_max_size: 512,
  export_daily_limit: 5,
  export_retention_hours: 72,
  thumbnail_mode: process.env.MOCK_THUMBNAILS === "manual" ? "manual" : "off",
  thumbnail_daily_limit: 3,
};
const DEFAULT_LIMITS = { ...LIMITS };
let apiCalls = 0;

// ---- World export (RFC 0021) ----
const EXPORT_MS = Number(process.env.MOCK_EXPORT_MS || 3000);
const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "world-export");
const PREVIEW_FILES = new Map(
  readdirSync(path.join(FIXTURES, "preview")).map((f) => [f, readFileSync(path.join(FIXTURES, "preview", f))]),
);
const EXPORT_ZIP = readFileSync(path.join(FIXTURES, "world.zip"));
const PREVIEW_FILE_RE = /^(index\.json|t\.-?\d+\.-?\d+\.[0-9a-f]+\.uwt)$/;
let worldExport = process.env.MOCK_WORLD_EXPORT === "1";
/** How the next exports finish: { snapshot } or { error }. */
let exportOutcome = { snapshot: "at_rest" };
/** @type {Map<string, object[]>} server -> exports, newest first */
const exportsByServer = new Map();
/** @type {Map<string, number[]>} tenant -> start times, for the daily limit */
const exportStarts = new Map();
const exportTimers = new Set();
/** @type {Map<string, {server: string, id: string}>} download token -> export */
const downloadTokens = new Map();

// ---- World thumbnails (RFC 0034) ----
const THUMBNAIL_MS = Number(process.env.MOCK_THUMBNAIL_MS || 2000);
const THUMB_FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "world-thumbnail");
const THUMBNAIL_FILES = new Map([
  ["thumb.webp", { body: readFileSync(path.join(THUMB_FIXTURES, "thumb.webp")), type: "image/webp" }],
  ["poster.png", { body: readFileSync(path.join(THUMB_FIXTURES, "poster.png")), type: "image/png" }],
]);
/** How the next thumbnail runs finish: {} or { error }. */
let thumbnailOutcome = {};
/** @type {Map<string, object>} server -> its one thumbnail view */
const thumbnails = new Map();
/** @type {Map<string, number[]>} server -> run start times, for the daily limit */
const thumbnailStarts = new Map();
const thumbnailTimers = new Set();

// What dsh-api derives from DSH_DEFAULT_PLUGINS, in install order.
const DEFAULT_PLUGINS = [
  {
    name: "Dan's Plugin Manager",
    version: "0.7.0-SNAPSHOT-8-8-2026",
    description: "Installs and updates plugins from Dan's Plugins in-game with /dpm.",
    download_url:
      "https://github.com/Dans-Plugins/Dans-Plugin-Manager/releases/download/v0.7.0-SNAPSHOT-8-8-2026/DansPluginManager-0.7.0-SNAPSHOT-8-8-2026.jar",
    project_url: "https://github.com/Dans-Plugins/Dans-Plugin-Manager",
  },
  {
    name: "ViaVersion",
    version: "5.12.0",
    description: "Lets players on newer Minecraft versions join your server.",
    download_url: "https://github.com/ViaVersion/ViaVersion/releases/download/5.12.0/ViaVersion-5.12.0.jar",
    project_url: "https://github.com/ViaVersion/ViaVersion",
  },
  {
    name: "ViaBackwards",
    version: "5.12.0",
    description: "Lets players on older Minecraft versions join your server.",
    download_url: "https://github.com/ViaVersion/ViaBackwards/releases/download/5.12.0/ViaBackwards-5.12.0.jar",
    project_url: "https://github.com/ViaVersion/ViaBackwards",
  },
];

// What dsh-api's GET /api/v1/catalog returns (a few of the real entries),
// sorted by title. Fiefs requires Medieval Factions, as on dansplugins.com.
const DPC = "https://dansplugins.com";
const CATALOG = [
  {
    slug: "currencies",
    title: "Currencies",
    description: "Lets factions mint their own currencies.",
    tags: ["economy"],
    requires: ["medieval-factions"],
    version: "v2.1.0",
    icon_url: null,
    project_url: `${DPC}/resources/currencies`,
  },
  {
    slug: "dans-plugin-manager",
    title: "Dan's Plugin Manager",
    description: "Installs and updates plugins from Dan's Plugins in-game with /dpm.",
    tags: ["utility"],
    requires: [],
    version: "v0.6.0",
    icon_url: null,
    project_url: `${DPC}/resources/dans-plugin-manager`,
  },
  {
    slug: "fiefs",
    title: "Fiefs",
    description: "Lets faction members claim land of their own inside their faction's territory.",
    tags: ["factions", "land"],
    requires: ["medieval-factions"],
    version: "v0.13.1",
    icon_url: null,
    project_url: `${DPC}/resources/fiefs`,
  },
  {
    slug: "medieval-factions",
    title: "Medieval Factions",
    description: "Factions with land claims, diplomacy, gates and duels.",
    tags: ["factions"],
    requires: [],
    version: "v7.0.0",
    icon_url: null,
    project_url: `${DPC}/resources/medieval-factions`,
  },
  {
    slug: "viabackwards",
    title: "ViaBackwards",
    description: "Lets players on older Minecraft versions join your server.",
    tags: ["compatibility"],
    requires: ["viaversion"],
    version: "5.12.0",
    icon_url: null,
    project_url: "https://github.com/ViaVersion/ViaBackwards",
  },
  {
    slug: "viaversion",
    title: "ViaVersion",
    description: "Lets players on newer Minecraft versions join your server.",
    tags: ["compatibility"],
    requires: [],
    version: "5.12.0",
    icon_url: null,
    project_url: "https://github.com/ViaVersion/ViaVersion",
  },
];
const catalogEntry = (slug) => CATALOG.find((p) => p.slug === slug);
// A new server's selection: the default plugins, pinned to the default jars.
const DEFAULT_SELECTION = [
  { slug: "dans-plugin-manager", title: "Dan's Plugin Manager", version: "0.7.0-SNAPSHOT-8-8-2026", requires: [] },
  { slug: "viaversion", title: "ViaVersion", version: "5.12.0", requires: [] },
  { slug: "viabackwards", title: "ViaBackwards", version: "5.12.0", requires: ["viaversion"] },
];
let pluginSelection = process.env.MOCK_PLUGIN_SELECTION !== "false";
// Arbor as a second server type (RFC 0045); off by default, as DSH_ARBOR is.
let arborEnabled = process.env.MOCK_ARBOR === "1";
/** Player UUIDs whose shared data the mock was asked to delete, for tests to read back. */
const deletedPlayers = [];
const ARBOR_MODS = { "dsh-link": "0.1.0", homes: "0.1.0", warps: "0.1.0" };
// What dsh-api serves from Arborworks/catalogue's catalogue.json (dsh-link itself is not listed).
const ARBOR_CATALOGUE = [
  {
    id: "homes",
    name: "Homes",
    description: "Players set homes and teleport back to them.",
    version: "0.1.0",
    url: "https://example.invalid/placeholder/homes.jar",
    sha256: "0".repeat(64),
    requires_arbor: "0.2.0",
    game_version: "26.3",
  },
  {
    id: "warps",
    name: "Warps",
    description: "Named places anyone can travel to.",
    version: "0.1.0",
    url: "https://example.invalid/placeholder/warps.jar",
    sha256: "1".repeat(64),
    requires_arbor: "0.2.0",
    game_version: "26.3",
  },
];
const WEBHOOK_RE = /^https:\/\/(?:discord|discordapp)\.com\/api\/webhooks\/\d+\/[\w-]+$/;
const UUID_RE = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;

/** @type {Map<string, Map<string, object>>} tenant -> name -> server */
const tenants = new Map();
const wakeTimers = new Map();
/** @type {Map<string, string>} name -> the 502 detail wake and delete answer with (test-only) */
const clusterErrors = new Map();
/** @type {Map<string, {id: number, username: string, password: string, email: string|null, createdAt: string}>} lowercased username -> user */
const users = new Map();
/** @type {Map<string, {username: string, issuedAt: string, expiresAt: string}>} token -> session */
const sessions = new Map();
const TOKEN_TTL_MS = 60 * 60 * 1000;
/** @type {Array<{id: number, username: string, message: string, page: string|null, created_at: string, status: "new"|"read"}>} newest last */
let feedback = [];
let nextFeedbackId = 1;
/** @type {Map<string, number[]>} username -> submission times (ms) within the last hour */
const feedbackTimes = new Map();

function isAdmin(username) {
  return username.toLowerCase() === ADMIN_USERNAME;
}

function resetFeedback() {
  feedback = [];
  nextFeedbackId = 1;
  feedbackTimes.clear();
}

const b64url = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");

function issueToken(username) {
  const now = Date.now();
  const header = b64url({ alg: "none", typ: "JWT" });
  const payload = b64url({
    sub: username,
    iat: Math.floor(now / 1000),
    exp: Math.floor((now + TOKEN_TTL_MS) / 1000),
    iss: "mock-userauth",
  });
  const token = `${header}.${payload}.${Math.random().toString(36).slice(2)}`;
  sessions.set(token, { username, issuedAt: new Date(now).toISOString(), expiresAt: new Date(now + TOKEN_TTL_MS).toISOString() });
  return token;
}

function bearerOf(req) {
  const m = /^Bearer (.+)$/.exec(req.headers.authorization || "");
  return m ? m[1] : null;
}

/** The username behind a live, unrevoked token, or null. */
function sessionOf(req) {
  const token = bearerOf(req);
  if (!token) return null;
  const session = sessions.get(token);
  if (!session) return null;
  if (new Date(session.expiresAt).getTime() < Date.now()) return null;
  return { token, ...session };
}

function tenantOf(req) {
  return sessionOf(req)?.username ?? null;
}

function passwordProblem(password) {
  if (typeof password !== "string" || password.length < 8 || password.length > 72) return "password must be 8-72 characters";
  if (!/[a-z]/.test(password)) return "password must contain a lowercase letter";
  if (!/[A-Z]/.test(password)) return "password must contain an uppercase letter";
  if (!/[0-9]/.test(password)) return "password must contain a digit";
  if (!/[^A-Za-z0-9]/.test(password)) return "password must contain a special character";
  return null;
}

function serversFor(tenant) {
  if (!tenants.has(tenant)) tenants.set(tenant, new Map());
  return tenants.get(tenant);
}

function findServer(name) {
  for (const servers of tenants.values()) {
    if (servers.has(name)) return servers.get(name);
  }
  return null;
}

function publicView(server) {
  // admin_password is only ever returned once, on creation; operator_username is write-only.
  const rest = { ...server };
  delete rest.admin_password;
  delete rest.operator_username;
  delete rest.plugins;
  delete rest.started_with;
  // Arbor fields exist only while DSH_ARBOR is on, as in dsh-api.
  if (!arborEnabled) {
    for (const key of ["server_type", "game_version", "link_enabled", "shared_enabled", "arbor_mods"]) delete rest[key];
  }
  // The webhook address is write-only: it never leaves the API (the live view says only whether it is set).
  delete rest.events_webhook_url;
  return rest;
}

const selectionKey = (server) =>
  [...server.plugins.values()]
    .map((p) => `${p.slug}@${p.version}`)
    .sort()
    .join(",");

/** The wrapper's boot script reconciling plugins/ against the selection. */
function startWithSelection(server) {
  server.started_with = new Set([...server.plugins.values()].map((p) => `${p.slug}@${p.version}`));
}

function pluginsView(server) {
  const pending = selectionKey(server) !== [...server.started_with].sort().join(",");
  const rows = [...server.plugins.values()].sort((a, b) => a.slug.localeCompare(b.slug));
  return {
    server: server.name,
    state: server.state,
    players_online: server.players_online,
    pending,
    plugins: rows.map((p) => ({
      slug: p.slug,
      title: p.title,
      version: p.version,
      added_by: p.added_by,
      requires: p.requires,
      required_by: rows.filter((o) => o.requires.includes(p.slug)).map((o) => o.slug).sort(),
      status: server.started_with.has(`${p.slug}@${p.version}`) ? "installed" : "pending",
    })),
  };
}

function send(res, status, body, headers = {}) {
  const payload = body === undefined ? "" : JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json",
    "access-control-allow-origin": "*",
    ...headers,
  });
  res.end(payload);
}

function readJson(req) {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        resolve(null);
      }
    });
  });
}

function stopProgression(server) {
  clearTimeout(wakeTimers.get(server.name));
  wakeTimers.delete(server.name);
}

/** provisioning → waking → awake, one step; anything else is left alone. */
function advance(server) {
  if (server.state === "provisioning") {
    startWithSelection(server);
    server.state = "waking";
    server.last_woken = new Date().toISOString();
  } else if (server.state === "waking") {
    server.state = "awake";
    server.players_online = 0;
  }
}

function scheduleWake(server) {
  stopProgression(server);
  wakeTimers.set(
    server.name,
    setTimeout(() => {
      if (server.state === "waking") advance(server);
    }, WAKE_MS),
  );
}

function scheduleProvisioning(server) {
  stopProgression(server);
  wakeTimers.set(
    server.name,
    setTimeout(() => {
      if (server.state !== "provisioning") return;
      advance(server);
      wakeTimers.set(
        server.name,
        setTimeout(() => {
          if (server.state === "waking") advance(server);
        }, PROVISION_MS / 2),
      );
    }, PROVISION_MS / 2),
  );
}

function revokeOtherSessions(username, keepToken) {
  for (const [token, session] of sessions) {
    if (token !== keepToken && session.username.toLowerCase() === username.toLowerCase()) sessions.delete(token);
  }
}

async function handle(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const { pathname } = url;
  const method = req.method || "GET";

  if (method === "OPTIONS") return send(res, 204);
  if (pathname.startsWith("/api/v1/")) apiCalls += 1;

  // ---- fake UserAuth ----
  if (pathname === "/userauth/register" && method === "POST") {
    const body = await readJson(req);
    if (!body) return send(res, 400, { message: "body must be JSON" });
    const username = typeof body.username === "string" ? body.username.trim() : "";
    if (username.length < 3 || username.length > 50) return send(res, 400, { message: "username must be 3-50 characters" });
    const problem = passwordProblem(body.password);
    if (problem) return send(res, 400, { message: problem });
    const email = typeof body.email === "string" && body.email.trim() ? body.email.trim() : null;
    if (email && !/^[^@\s]+@[^@\s]+$/.test(email)) return send(res, 400, { message: "email is not valid" });
    if (users.has(username.toLowerCase())) return send(res, 409, { message: "username is already taken" });
    if (email && [...users.values()].some((u) => u.email?.toLowerCase() === email.toLowerCase())) {
      return send(res, 409, { message: "email is already taken" });
    }
    const user = { id: users.size + 1, username, password: body.password, email, createdAt: new Date().toISOString() };
    users.set(username.toLowerCase(), user);
    return send(res, 201, { id: user.id, username: user.username, email: user.email, createdAt: user.createdAt });
  }
  if (pathname === "/userauth/login" && method === "POST") {
    const body = await readJson(req);
    if (!body || typeof body.username !== "string" || typeof body.password !== "string" || !body.username || !body.password) {
      return send(res, 400, { message: "username and password are required" });
    }
    const user = users.get(body.username.trim().toLowerCase());
    if (!user || user.password !== body.password) return send(res, 401, { message: "invalid username or password" });
    const token = issueToken(user.username);
    const session = sessions.get(token);
    return send(res, 200, { token, tokenType: "Bearer", expiresAt: session.expiresAt, refreshToken: `refresh-${Math.random().toString(36).slice(2)}` });
  }
  if (pathname === "/userauth/session/validate" && method === "GET") {
    const session = sessionOf(req);
    if (!session) return send(res, 401, { message: "invalid or expired token" });
    return send(res, 200, { valid: true, username: session.username, roles: ["USER"], issuedAt: session.issuedAt, expiresAt: session.expiresAt });
  }
  if (pathname === "/userauth/logout" && method === "POST") {
    const token = bearerOf(req);
    if (!token || !sessions.has(token)) return send(res, 401, { message: "invalid or expired token" });
    sessions.delete(token);
    return send(res, 204);
  }
  if (pathname === `/userauth${CHANGE_PASSWORD_PATH}` && method === "POST") {
    const session = sessionOf(req);
    if (!session) return send(res, 401, { message: "invalid or expired token" });
    const body = await readJson(req);
    if (!body || typeof body.currentPassword !== "string" || typeof body.newPassword !== "string") {
      return send(res, 400, { message: "currentPassword and newPassword are required" });
    }
    const user = users.get(session.username.toLowerCase());
    if (!user || user.password !== body.currentPassword) return send(res, 401, { message: "current password is incorrect" });
    const problem = passwordProblem(body.newPassword);
    if (problem) return send(res, 400, { message: problem });
    if (body.newPassword === body.currentPassword) return send(res, 400, { message: "new password must be different from the current password" });
    user.password = body.newPassword;
    revokeOtherSessions(user.username, session.token);
    return send(res, 204);
  }

  // ---- test-only controls ----
  if (method === "POST" && pathname === "/mock/reset") {
    tenants.clear();
    users.clear();
    sessions.clear();
    for (const t of wakeTimers.values()) clearTimeout(t);
    wakeTimers.clear();
    clusterErrors.clear();
    resetFeedback();
    pluginSelection = process.env.MOCK_PLUGIN_SELECTION !== "false";
    arborEnabled = process.env.MOCK_ARBOR === "1";
    deletedPlayers.length = 0;
    worldExport = process.env.MOCK_WORLD_EXPORT === "1";
    exportOutcome = { snapshot: "at_rest" };
    for (const t of exportTimers) clearTimeout(t);
    exportTimers.clear();
    exportsByServer.clear();
    exportStarts.clear();
    downloadTokens.clear();
    for (const t of thumbnailTimers) clearTimeout(t);
    thumbnailTimers.clear();
    thumbnails.clear();
    thumbnailStarts.clear();
    thumbnailOutcome = {};
    Object.assign(LIMITS, DEFAULT_LIMITS);
    return send(res, 204);
  }
  if (method === "POST" && pathname === "/mock/thumbnails") {
    const body = (await readJson(req)) ?? {};
    if (body.mode === "off" || body.mode === "manual") LIMITS.thumbnail_mode = body.mode;
    if (body.outcome && typeof body.outcome === "object") thumbnailOutcome = body.outcome;
    return send(res, 204);
  }
  if (method === "POST" && pathname === "/mock/limits") {
    Object.assign(LIMITS, await readJson(req));
    return send(res, 204);
  }
  if (method === "GET" && pathname === "/mock/api-calls") return send(res, 200, { count: apiCalls });
  if (method === "POST" && pathname === "/mock/world-export") {
    const body = (await readJson(req)) ?? {};
    if (typeof body.enabled === "boolean") worldExport = body.enabled;
    if (body.outcome && typeof body.outcome === "object") exportOutcome = body.outcome;
    return send(res, 204);
  }
  const dl = /^\/mock\/download\/([A-Za-z0-9_-]+)$/.exec(pathname);
  if (dl && method === "GET") {
    const target = downloadTokens.get(dl[1]);
    if (!target) return send(res, 404, { detail: "not found" });
    res.writeHead(200, {
      "content-type": "application/zip",
      "content-disposition": `attachment; filename="${target.server}-world-${target.id}.zip"`,
    });
    return res.end(EXPORT_ZIP);
  }
  if (method === "POST" && pathname === "/mock/arbor") {
    const body = await readJson(req);
    arborEnabled = body?.enabled === true;
    return send(res, 204);
  }
  if (method === "GET" && pathname === "/v1/arbor/catalogue") {
    return arborEnabled ? send(res, 200, ARBOR_CATALOGUE) : send(res, 404, { message: "not found" });
  }
  if (method === "GET" && pathname === "/mock/deleted-players") return send(res, 200, deletedPlayers);
  if (method === "POST" && pathname === "/mock/plugins") {
    const body = await readJson(req);
    pluginSelection = body?.enabled !== false;
    return send(res, 204);
  }
  if (method === "POST" && pathname === "/mock/feedback/reset") {
    resetFeedback();
    return send(res, 204);
  }
  let m = /^\/mock\/servers\/([^/]+)\/state$/.exec(pathname);
  if (m && method === "POST") {
    const server = findServer(m[1]);
    if (!server) return send(res, 404, { message: "no such server" });
    const body = await readJson(req);
    stopProgression(server);
    if (body?.state) server.state = body.state;
    if (body?.players_online !== undefined) server.players_online = body.players_online;
    if (body?.state === "awake" && !server.last_woken) server.last_woken = new Date().toISOString();
    return send(res, 200, publicView(server));
  }
  m = /^\/mock\/servers\/([^/]+)\/advance$/.exec(pathname);
  if (m && method === "POST") {
    const server = findServer(m[1]);
    if (!server) return send(res, 404, { message: "no such server" });
    stopProgression(server);
    advance(server);
    return send(res, 200, publicView(server));
  }
  m = /^\/mock\/servers\/([^/]+)\/cluster-error$/.exec(pathname);
  if (m && method === "POST") {
    const server = findServer(m[1]);
    if (!server) return send(res, 404, { message: "no such server" });
    const body = await readJson(req);
    if (body && typeof body.detail === "string") clusterErrors.set(server.name, body.detail);
    else clusterErrors.delete(server.name);
    return send(res, 204);
  }

  // ---- dsh-api ----
  if (pathname === "/api/v1/limits" && method === "GET") {
    return send(res, 200, LIMITS);
  }
  if (pathname === "/api/v1/default-plugins" && method === "GET") return send(res, 200, DEFAULT_PLUGINS);
  if (pathname === "/api/v1/catalog" && method === "GET") {
    if (!pluginSelection) return send(res, 503, { detail: "choosing plugins is not switched on for this service yet" });
    return send(res, 200, CATALOG);
  }

  m = /^\/v1\/link\/players\/([^/]+)$/.exec(pathname);
  if (m) {
    if (!arborEnabled) return send(res, 404, { message: "not found" });
    if (!tenantOf(req)) return send(res, 401, { message: "a valid bearer token is required" });
    if (method !== "DELETE") return send(res, 405, { message: "method not allowed" });
    if (!UUID_RE.test(decodeURIComponent(m[1]))) return send(res, 422, { message: "player must be a UUID" });
    deletedPlayers.push(decodeURIComponent(m[1]).toLowerCase());
    return send(res, 200, { deleted: true });
  }

  if (!pathname.startsWith("/api/v1/servers") && !pathname.startsWith("/api/v1/feedback") && pathname !== "/api/v1/me") {
    return send(res, 404, { message: "not found" });
  }

  const tenant = tenantOf(req);
  if (!tenant) return send(res, 401, { message: "a valid bearer token is required" });

  if (pathname === "/api/v1/me" && method === "GET") return send(res, 200, { username: tenant, is_admin: isAdmin(tenant) });

  // ---- feedback ----
  if (pathname === "/api/v1/feedback" && method === "POST") {
    const body = await readJson(req);
    if (!body) return send(res, 400, { message: "body must be JSON" });
    const message = typeof body.message === "string" ? body.message.trim() : "";
    if (!message || message.length > FEEDBACK_MAX_LENGTH) {
      return send(res, 422, { message: `message must be 1-${FEEDBACK_MAX_LENGTH} characters` });
    }
    const page = typeof body.page === "string" && body.page ? body.page.slice(0, 200) : null;
    const now = Date.now();
    const recent = (feedbackTimes.get(tenant) ?? []).filter((t) => now - t < HOUR_MS);
    if (recent.length >= FEEDBACK_PER_HOUR) {
      return send(res, 429, { message: `at most ${FEEDBACK_PER_HOUR} pieces of feedback an hour` }, { "retry-after": "3600" });
    }
    recent.push(now);
    feedbackTimes.set(tenant, recent);
    const item = { id: nextFeedbackId++, username: tenant, message, page, created_at: new Date(now).toISOString(), status: "new" };
    feedback.push(item);
    return send(res, 201, item);
  }
  if (pathname === "/api/v1/feedback" && method === "GET") {
    if (!isAdmin(tenant)) return send(res, 403, { message: "admin only" });
    const status = url.searchParams.get("status") ?? "new";
    if (!["new", "read", "all"].includes(status)) return send(res, 422, { message: "status must be new, read or all" });
    const items = feedback.filter((f) => status === "all" || f.status === status);
    return send(res, 200, [...items].reverse());
  }
  m = /^\/api\/v1\/feedback\/(\d+)$/.exec(pathname);
  if (m && method === "PATCH") {
    if (!isAdmin(tenant)) return send(res, 403, { message: "admin only" });
    const item = feedback.find((f) => f.id === Number(m[1]));
    if (!item) return send(res, 404, { message: `no feedback with id ${m[1]}` });
    const body = await readJson(req);
    if (!body || (body.status !== "read" && body.status !== "new")) return send(res, 422, { message: "status must be read or new" });
    item.status = body.status;
    return send(res, 200, item);
  }
  if (pathname.startsWith("/api/v1/feedback")) return send(res, 404, { message: "not found" });

  const servers = serversFor(tenant);

  m = /^\/api\/v1\/servers\/([^/]+)\/(live|link)$/.exec(pathname);
  if (m) {
    const target = servers.get(m[1]);
    if (!arborEnabled || !target || target.server_type !== "arbor") return send(res, 404, { message: "not found" });
    const live = () => {
      const online = target.players_online ?? 0;
      const fresh = !!target.link_enabled && target.state === "awake";
      const now = Date.now();
      const hook = target.events_webhook_url;
      return {
        server: target.name,
        server_type: "arbor",
        game_version: target.game_version,
        link_enabled: !!target.link_enabled,
        shared_enabled: !!target.shared_enabled,
        events_webhook: hook
          ? { set: true, hint: `https://discord.com/api/webhooks/${hook.split("/").at(-2)}/…` }
          : { set: false, hint: null },
        fresh,
        status: fresh
          ? {
              at: new Date(now - 10_000).toISOString(),
              players_online: online,
              players_max: 20,
              tps: 19.8,
              mspt: 12.5,
              uptime_s: 3600,
              empty_since: online === 0 ? new Date(now - 5 * 60_000).toISOString() : null,
              last_save: new Date(now - 90_000).toISOString(),
            }
          : null,
      };
    };
    if (m[2] === "live" && method === "GET") return send(res, 200, live());
    if (m[2] === "link" && method === "PUT") {
      const body = (await readJson(req)) ?? {};
      if (typeof body.link_enabled === "boolean") {
        target.link_enabled = body.link_enabled;
        if (!body.link_enabled) target.shared_enabled = false;
      }
      if (typeof body.shared_enabled === "boolean") {
        if (body.shared_enabled && !target.link_enabled) {
          return send(res, 409, { message: "turn on dsh-link before sharing data between servers" });
        }
        target.shared_enabled = body.shared_enabled;
      }
      if ("events_webhook_url" in body) {
        if (!body.events_webhook_url) delete target.events_webhook_url;
        else if (typeof body.events_webhook_url === "string" && WEBHOOK_RE.test(body.events_webhook_url)) {
          target.events_webhook_url = body.events_webhook_url;
        } else return send(res, 422, { detail: "events_webhook_url must be a discord.com webhook address" });
      }
      return send(res, 200, live());
    }
    return send(res, 405, { message: "method not allowed" });
  }

  if (pathname === "/api/v1/servers" && method === "GET") {
    return send(res, 200, [...servers.values()].map(publicView));
  }

  if (pathname === "/api/v1/servers" && method === "POST") {
    const body = await readJson(req);
    if (!body) return send(res, 400, { message: "body must be JSON" });
    const name = String(body.name ?? "");
    if (!NAME_RE.test(name) || name.includes("omcsi")) {
      return send(res, 422, {
        message: "name must be 2-31 characters: lowercase letters, digits and hyphens, starting with a letter, and must not contain 'omcsi'",
      });
    }
    if (findServer(name)) return send(res, 409, { message: `the name '${name}' is already taken` });
    // The slot is reserved before provisioning starts, so a second create in
    // that window is told about the first rather than about the cap.
    const pending = [...servers.values()].find((s) => s.state === "provisioning");
    if (pending) return send(res, 409, { detail: "a server is already being created for this account", server: pending.name });
    if (servers.size >= LIMITS.servers_per_tenant) {
      return send(res, 403, { message: `the free tier allows ${LIMITS.servers_per_tenant} server per account` });
    }
    const wantsArbor = body.server_type === "arbor";
    if (body.server_type !== undefined && body.server_type !== "spigot" && !(wantsArbor && arborEnabled)) {
      return send(res, 422, { message: "server_type is not available on this service" });
    }
    const arborFields = wantsArbor
      ? {
          server_type: "arbor",
          game_version: "26.3",
          link_enabled: false,
          shared_enabled: false,
          arbor_mods: [
            { id: "dsh-link", version: "0.1.0" },
            ...(Array.isArray(body.arbor_mods) ? body.arbor_mods : [])
              .filter((m) => m && typeof m.id === "string" && ARBOR_MODS[m.id] && m.id !== "dsh-link" && /^[0-9a-f]{64}$/.test(m.sha256 ?? ""))
              .map((m) => ({ id: m.id, url: m.url, sha256: m.sha256 })),
          ],
        }
      : { server_type: "spigot", game_version: "26.2" };
    const server = {
      ...arborFields,
      name,
      hostname: `${name}.example.com`,
      dashboard_url: `https://${name}.example.com/dashboard`,
      state: "provisioning",
      last_woken: null,
      players_online: null,
      motd: body.motd ? String(body.motd) : "A Minecraft Server",
      operator_username: body.operator_username ? String(body.operator_username) : null,
      admin_password: `mock-${Math.random().toString(36).slice(2, 10)}`,
      plugins: new Map(DEFAULT_SELECTION.map((p) => [p.slug, { ...p, added_by: "default" }])),
      started_with: new Set(),
    };
    startWithSelection(server);
    servers.set(name, server);
    scheduleProvisioning(server);
    return send(res, 202, { ...publicView(server), admin_password: server.admin_password });
  }

  m = /^\/api\/v1\/servers\/([^/]+)\/exports(?:\/([^/]+)(?:\/(link|preview\/[^/]+))?)?$/.exec(pathname);
  if (m) return handleExports(req, res, tenant, servers.get(m[1]), m[2] ?? null, m[3] ?? null);

  m = /^\/api\/v1\/servers\/([^/]+)\/thumbnail(?:\/([^/]+))?$/.exec(pathname);
  if (m) return handleThumbnail(req, res, servers.get(m[1]), m[2] ? decodeURIComponent(m[2]) : null);

  m = /^\/api\/v1\/servers\/([^/]+)\/plugins(?:\/([^/]+))?$/.exec(pathname);
  if (m) return handlePlugins(req, res, servers.get(m[1]), m[2] ? decodeURIComponent(m[2]) : null);

  m = /^\/api\/v1\/servers\/([^/]+)(\/wake)?$/.exec(pathname);
  if (!m) return send(res, 404, { message: "not found" });
  const server = servers.get(m[1]);
  if (!server) return send(res, 404, { message: `no server named '${m[1]}'` });

  // dsh-api answers a failed cluster operation with 502 and a detail that is
  // written to be shown to the user; this is that answer, for wake and delete.
  if (clusterErrors.has(server.name) && ((m[2] === "/wake" && method === "POST") || (!m[2] && method === "DELETE"))) {
    return send(res, 502, { detail: clusterErrors.get(server.name) });
  }

  if (m[2] === "/wake" && method === "POST") {
    if (server.state === "asleep" || server.state === "failed" || server.state === "stopped") {
      startWithSelection(server);
      server.state = "waking";
      server.players_online = null;
      server.last_woken = new Date().toISOString();
      scheduleWake(server);
    }
    return send(res, 202, publicView(server));
  }
  if (!m[2] && method === "GET") return send(res, 200, publicView(server));
  if (!m[2] && method === "DELETE") {
    const force = url.searchParams.get("force") === "true";
    if ((server.players_online ?? 0) > 0 && !force) {
      return send(res, 409, { message: `${server.players_online} player(s) are online; pass force=true to delete anyway` });
    }
    stopProgression(server);
    servers.delete(server.name);
    thumbnails.delete(server.name); // deleted with its server (RFC 0034 §5)
    return send(res, 204);
  }
  return send(res, 405, { message: "method not allowed" });
}

async function handlePlugins(req, res, server, slug) {
  const method = req.method || "GET";
  if (!pluginSelection) return send(res, 503, { detail: "choosing plugins is not switched on for this service yet" });
  if (!server) return send(res, 404, { detail: "no such server" });
  if (!slug && method === "GET") return send(res, 200, pluginsView(server));
  if (method !== "GET" && server.state === "provisioning") {
    return send(res, 409, { detail: "the server is being created; try again once it is up" });
  }

  if (slug === "apply" && method === "POST") {
    const body = (await readJson(req)) ?? {};
    if (server.state === "asleep") return send(res, 202, { applies: "next_start" });
    if (server.state !== "awake" && server.state !== "stopped") {
      return send(res, 409, { detail: `the server is ${server.state}; try again once it is up` });
    }
    const online = server.state === "awake" ? (server.players_online ?? 0) : 0;
    if (online > 0 && body.confirm_players !== true) {
      return send(res, 409, { detail: `${online} player(s) online; confirm to restart anyway`, players_online: online });
    }
    // The wrapper pod is deleted; it comes back up with the new selection.
    startWithSelection(server);
    server.state = "waking";
    server.players_online = null;
    scheduleWake(server);
    return send(res, 202, { applies: "restarting" });
  }

  if (slug && method === "PUT") {
    if (!catalogEntry(slug)) return send(res, 404, { detail: `no plugin '${slug}' in the catalog` });
    const added = [];
    const queue = [[slug, "tenant"]];
    while (queue.length > 0) {
      const [current, addedBy] = queue.shift();
      if (server.plugins.has(current)) continue;
      const entry = catalogEntry(current);
      server.plugins.set(current, { slug: current, title: entry.title, version: entry.version, requires: entry.requires, added_by: addedBy });
      added.push(current);
      queue.push(...entry.requires.map((dep) => [dep, "dependency"]));
    }
    return send(res, 200, { added, ...pluginsView(server) });
  }

  if (slug && method === "DELETE") {
    if (!server.plugins.has(slug)) return send(res, 404, { detail: `'${slug}' is not installed on this server` });
    const dependents = [...server.plugins.values()].filter((p) => p.requires.includes(slug)).map((p) => p.slug).sort();
    if (dependents.length > 0) {
      return send(res, 409, { detail: `${slug} is needed by ${dependents.join(", ")}`, required_by: dependents });
    }
    server.plugins.delete(slug);
    const remaining = [...server.plugins.values()];
    const unused = remaining
      .filter((p) => p.added_by === "dependency" && !remaining.some((o) => o.requires.includes(p.slug)))
      .map((p) => p.slug)
      .sort();
    return send(res, 200, { removed: slug, unused_dependencies: unused, ...pluginsView(server) });
  }
  return send(res, 405, { message: "method not allowed" });
}

function scheduleExportStep(item, delay, step) {
  const timer = setTimeout(() => {
    exportTimers.delete(timer);
    step(item);
  }, delay);
  exportTimers.add(timer);
}

/** queued → copying → exporting → packaging → ready (or failed), spread over EXPORT_MS. */
function runExport(item) {
  const slice = EXPORT_MS / 4;
  scheduleExportStep(item, slice, (e) => Object.assign(e, { status: "running", phase: "copying" }));
  scheduleExportStep(item, 2 * slice, (e) => Object.assign(e, { phase: "exporting" }));
  scheduleExportStep(item, 3 * slice, (e) => Object.assign(e, { phase: "packaging" }));
  const outcome = { ...exportOutcome };
  scheduleExportStep(item, EXPORT_MS, (e) => {
    const finished = new Date();
    if (outcome.error) {
      Object.assign(e, { status: "failed", phase: null, error: outcome.error, finished_at: finished.toISOString() });
      return;
    }
    Object.assign(e, {
      status: "ready",
      phase: null,
      area: e.area ?? { x1: -128, z1: -128, x2: 127, z2: 127 },
      snapshot: outcome.snapshot ?? "at_rest",
      finished_at: finished.toISOString(),
      expires_at: new Date(finished.getTime() + LIMITS.export_retention_hours * HOUR_MS).toISOString(),
      stats: { blocks_scanned: 25165824, instances: 1069183, zip_bytes: 9123456, preview_bytes: 412345 },
    });
  });
}

async function handleExports(req, res, tenant, server, id, sub) {
  const method = req.method || "GET";
  if (!worldExport) return send(res, 503, { detail: "world export is not enabled" });
  if (!server) return send(res, 404, { detail: "no such server" });
  const list = exportsByServer.get(server.name) ?? [];
  exportsByServer.set(server.name, list);

  if (!id && method === "GET") return send(res, 200, { exports: list });
  if (!id && method === "POST") {
    const body = (await readJson(req)) ?? {};
    if (server.state === "provisioning" || server.state === "failed") {
      return send(res, 409, { detail: `the server is ${server.state}; try again once it is up` });
    }
    if (list.some((e) => e.status === "queued" || e.status === "running")) {
      return send(res, 409, { detail: "an export of this server is already running" });
    }
    let area = null;
    if (body.area) {
      const { x1, z1, x2, z2 } = body.area;
      if (![x1, z1, x2, z2].every(Number.isInteger)) return send(res, 422, { detail: "area corners must be whole numbers" });
      if (Math.abs(x2 - x1) + 1 > LIMITS.export_max_size || Math.abs(z2 - z1) + 1 > LIMITS.export_max_size) {
        return send(res, 422, { detail: `the area can be at most ${LIMITS.export_max_size} x ${LIMITS.export_max_size} blocks` });
      }
      area = { x1: Math.min(x1, x2), z1: Math.min(z1, z2), x2: Math.max(x1, x2), z2: Math.max(z1, z2) };
    }
    const now = Date.now();
    const starts = (exportStarts.get(tenant) ?? []).filter((t) => now - t < 24 * HOUR_MS);
    if (starts.length >= LIMITS.export_daily_limit) {
      const retryAfter = Math.ceil((starts[0] + 24 * HOUR_MS - now) / 1000);
      return send(res, 429, { detail: `at most ${LIMITS.export_daily_limit} exports a day`, retry_after: retryAfter });
    }
    exportStarts.set(tenant, [...starts, now]);
    const item = {
      id: Math.random().toString(16).slice(2, 14).padEnd(12, "0"),
      server: server.name,
      status: "queued",
      phase: null,
      area,
      custom_area: area !== null,
      snapshot: null,
      created_at: new Date(now).toISOString(),
      finished_at: null,
      expires_at: null,
      error: null,
      stats: null,
    };
    list.unshift(item);
    runExport(item);
    return send(res, 202, item);
  }

  const item = list.find((e) => e.id === id);
  if (!item) return send(res, 404, { detail: "no such export" });
  if (!sub && method === "GET") return send(res, 200, item);
  if (!sub && method === "DELETE") {
    if (item.status === "queued" || item.status === "running") {
      return send(res, 409, { detail: "the export is still running; delete it once it has finished" });
    }
    list.splice(list.indexOf(item), 1);
    return send(res, 204);
  }
  if (sub === "link" && method === "POST") {
    if (item.status !== "ready") return send(res, 404, { detail: "the export is not ready" });
    const token = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
    downloadTokens.set(token, { server: server.name, id: item.id });
    return send(res, 200, {
      url: `http://127.0.0.1:${PORT}/mock/download/${token}`,
      expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
    });
  }
  if (sub?.startsWith("preview/") && method === "GET") {
    const file = decodeURIComponent(sub.slice("preview/".length));
    if (item.status !== "ready" || !PREVIEW_FILE_RE.test(file) || !PREVIEW_FILES.has(file)) {
      return send(res, 404, { detail: "no such preview file" });
    }
    res.writeHead(200, { "content-type": file.endsWith(".json") ? "application/json" : "application/octet-stream" });
    return res.end(PREVIEW_FILES.get(file));
  }
  return send(res, 405, { message: "method not allowed" });
}

/** queued → running → ready (or failed, keeping the previous picture), over THUMBNAIL_MS. */
function runThumbnail(view) {
  const outcome = { ...thumbnailOutcome };
  const step = (delay, fn) => {
    const timer = setTimeout(() => {
      thumbnailTimers.delete(timer);
      fn();
    }, delay);
    thumbnailTimers.add(timer);
  };
  step(THUMBNAIL_MS / 3, () => Object.assign(view, { status: "running", phase: "thumbnail" }));
  step(THUMBNAIL_MS, () => {
    if (outcome.error) return Object.assign(view, { status: "failed", phase: null, error: outcome.error });
    Object.assign(view, {
      status: "ready",
      phase: null,
      error: null,
      rendered_at: new Date().toISOString(),
      has_picture: true,
      area: { x1: -96, z1: -64, x2: 31, z2: 63 },
      snapshot: "at_rest",
      strata: "0.6.0",
      frames: 12,
      size: [200, 132],
      ms: 250,
    });
  });
}

async function handleThumbnail(req, res, server, file) {
  const method = req.method || "GET";
  if (LIMITS.thumbnail_mode === "off") return send(res, 503, { detail: "world thumbnails are not enabled" });
  if (!server) return send(res, 404, { detail: "no such server" });
  const view = thumbnails.get(server.name);
  if (!file && method === "GET") return view ? send(res, 200, view) : send(res, 404, { detail: "no picture yet" });
  if (!file && method === "POST") {
    if (server.state === "provisioning" || server.state === "failed") {
      return send(res, 409, { detail: `the server is ${server.state}; try again once it is up` });
    }
    if (view && (view.status === "queued" || view.status === "running")) {
      return send(res, 409, { detail: "the picture is already being drawn" });
    }
    const now = Date.now();
    const starts = (thumbnailStarts.get(server.name) ?? []).filter((t) => now - t < 24 * HOUR_MS);
    if (starts.length >= LIMITS.thumbnail_daily_limit) {
      const retryAfter = Math.ceil((starts[0] + 24 * HOUR_MS - now) / 1000);
      return send(res, 429, {
        detail: `the picture can be refreshed ${LIMITS.thumbnail_daily_limit} times a day; try again later`,
        retry_after: retryAfter,
      });
    }
    thumbnailStarts.set(server.name, [...starts, now]);
    const next = view ?? { server: server.name, rendered_at: null, has_picture: false };
    Object.assign(next, { status: "queued", phase: null, error: null, requested_at: new Date(now).toISOString() });
    thumbnails.set(server.name, next);
    runThumbnail(next);
    return send(res, 202, next);
  }
  if (file && method === "GET") {
    const entry = THUMBNAIL_FILES.get(file);
    if (!entry || !view?.has_picture) return send(res, 404, { detail: "no picture yet" });
    const etag = `"${view.rendered_at.replace(/[^0-9]/g, "")}-${file.split(".")[0]}"`;
    const headers = { "cache-control": "private, max-age=300", etag };
    if (req.headers["if-none-match"] === etag) {
      res.writeHead(304, headers);
      return res.end();
    }
    res.writeHead(200, { ...headers, "content-type": entry.type });
    return res.end(entry.body);
  }
  return send(res, 405, { message: "method not allowed" });
}

http
  .createServer((req, res) => {
    handle(req, res).catch((err) => {
      console.error(err);
      send(res, 500, { message: "mock failure" });
    });
  })
  .listen(PORT, "127.0.0.1", () => {
    console.log(`mock dsh-api + userauth listening on http://127.0.0.1:${PORT}`);
  });
