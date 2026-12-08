import "server-only";
import { apiBaseUrl } from "./config";
import type {
  AddedPlugins,
  ArborCatalogMod,
  ApplyResult,
  CatalogPlugin,
  CreatedServer,
  CreateServerPayload,
  DefaultPlugin,
  Feedback,
  FeedbackFilter,
  FeedbackRequest,
  FeedbackStatus,
  Limits,
  LinkLive,
  LinkUpdate,
  Me,
  RemovedPlugin,
  Server,
  ServerPlugins,
  ExportArea,
  ExportLink,
  WorldExport,
  WorldExportList,
  WorldThumbnail,
} from "./types";

/** What the user is told when dsh-api gave no answer; a 502 with a detail is not that. */
export const NOT_REACHABLE = "The hosting service is not reachable right now. Try again in a moment.";

/**
 * An error response from dsh-api, with the upstream status preserved. The
 * body's `detail` (FastAPI's key) or `message` becomes the message; a
 * `server` field, which the create endpoint adds to its "already being
 * created" 409, is carried along so the client can link to that server.
 * A 502 from dsh-api itself carries a detail that is safe to show (its
 * ClusterError handler); a gateway answer with no JSON body — an ingress
 * standing in for an API that is down — is reported as "not reachable".
 */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly server?: string,
    /** Set on the plugin apply endpoint's 409: the players a restart would disconnect. */
    public readonly playersOnline?: number,
    /** Set on the export endpoint's 429: seconds until another export is allowed. */
    public readonly retryAfter?: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

const GATEWAY_STATUSES = [502, 503, 504];

async function errorFrom(response: Response): Promise<ApiError> {
  let message: string | undefined;
  let server: string | undefined;
  let playersOnline: number | undefined;
  let retryAfter: number | undefined;
  try {
    const body = await response.json();
    if (body && typeof body.detail === "string") message = body.detail;
    else if (body && typeof body.message === "string") message = body.message;
    if (body && typeof body.server === "string") server = body.server;
    if (body && typeof body.players_online === "number") playersOnline = body.players_online;
    if (body && typeof body.retry_after === "number") retryAfter = body.retry_after;
    // FastAPI's own validation errors carry a list of {msg} rather than a sentence.
    if (message === undefined && body && Array.isArray(body.detail)) {
      const msgs = body.detail.map((d: { msg?: unknown }) => (typeof d?.msg === "string" ? d.msg : null)).filter(Boolean);
      if (msgs.length > 0) message = msgs.join("; ");
    }
  } catch {
    // no JSON body
  }
  if (message === undefined) {
    message = GATEWAY_STATUSES.includes(response.status)
      ? NOT_REACHABLE
      : response.statusText || `dsh-api returned ${response.status}`;
  }
  return new ApiError(response.status, message, server, playersOnline, retryAfter);
}

async function call<T>(path: string, init: RequestInit & { token?: string | null } = {}): Promise<T> {
  const { token, ...rest } = init;
  const headers = new Headers(rest.headers);
  headers.set("accept", "application/json");
  if (rest.body) headers.set("content-type", "application/json");
  if (token) headers.set("authorization", `Bearer ${token}`);

  const response = await fetch(`${apiBaseUrl()}${path}`, { ...rest, headers, cache: "no-store" });
  if (!response.ok) throw await errorFrom(response);
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

/**
 * A preview file of an export, passed through as bytes: usd-web tiles are
 * gzip binaries the viewer decodes itself. Returns the upstream response so
 * the route handler can keep its status and content type.
 */
export async function fetchExportPreview(token: string, name: string, id: string, file: string): Promise<Response> {
  return fetch(
    `${apiBaseUrl()}/api/v1/servers/${encodeURIComponent(name)}/exports/${encodeURIComponent(id)}/preview/${encodeURIComponent(file)}`,
    { headers: { authorization: `Bearer ${token}` }, cache: "no-store" },
  );
}

/**
 * A thumbnail file (RFC 0034), passed through as bytes. ``If-None-Match`` is
 * forwarded so an unchanged picture costs a 304, not the bytes.
 */
export async function fetchThumbnailFile(
  token: string,
  name: string,
  file: string,
  ifNoneMatch: string | null,
): Promise<Response> {
  const headers: Record<string, string> = { authorization: `Bearer ${token}` };
  if (ifNoneMatch) headers["if-none-match"] = ifNoneMatch;
  return fetch(`${apiBaseUrl()}/api/v1/servers/${encodeURIComponent(name)}/thumbnail/${encodeURIComponent(file)}`, {
    headers,
    cache: "no-store",
  });
}

export const api = {
  limits: () => call<Limits>("/api/v1/limits"),
  defaultPlugins: () => call<DefaultPlugin[]>("/api/v1/default-plugins"),
  listServers: (token: string) => call<Server[]>("/api/v1/servers", { token }),
  getServer: (token: string, name: string) => call<Server>(`/api/v1/servers/${encodeURIComponent(name)}`, { token }),
  /** 202 with the server in state `provisioning`; GET reports the progress from there. */
  createServer: (token: string, body: CreateServerPayload) =>
    call<CreatedServer>("/api/v1/servers", { token, method: "POST", body: JSON.stringify(body) }),
  wakeServer: (token: string, name: string) =>
    call<Server>(`/api/v1/servers/${encodeURIComponent(name)}/wake`, { token, method: "POST" }),
  deleteServer: (token: string, name: string, force: boolean) =>
    call<void>(`/api/v1/servers/${encodeURIComponent(name)}${force ? "?force=true" : ""}`, { token, method: "DELETE" }),
  // Arbor servers (RFC 0045). The catalogue route exists only while DSH_ARBOR is on (404 otherwise);
  // 503 means on, but the catalogue repo could not be read.
  arborCatalogue: () => call<ArborCatalogMod[]>("/v1/arbor/catalogue"),
  liveStatus: (token: string, name: string) => call<LinkLive>(`/api/v1/servers/${encodeURIComponent(name)}/live`, { token }),
  setLink: (token: string, name: string, update: LinkUpdate) =>
    call<LinkLive>(`/api/v1/servers/${encodeURIComponent(name)}/link`, { token, method: "PUT", body: JSON.stringify(update) }),
  /** Deletes every shared record of one player (by UUID) across the tenant's servers, with the tenant's own token. */
  deletePlayerData: (token: string, uuid: string) =>
    call<Record<string, unknown>>(`/v1/link/players/${encodeURIComponent(uuid)}`, { token, method: "DELETE" }),
  catalog: () => call<CatalogPlugin[]>("/api/v1/catalog"),
  serverPlugins: (token: string, name: string) =>
    call<ServerPlugins>(`/api/v1/servers/${encodeURIComponent(name)}/plugins`, { token }),
  addPlugin: (token: string, name: string, slug: string) =>
    call<AddedPlugins>(`/api/v1/servers/${encodeURIComponent(name)}/plugins/${encodeURIComponent(slug)}`, {
      token,
      method: "PUT",
    }),
  removePlugin: (token: string, name: string, slug: string) =>
    call<RemovedPlugin>(`/api/v1/servers/${encodeURIComponent(name)}/plugins/${encodeURIComponent(slug)}`, {
      token,
      method: "DELETE",
    }),
  /** 202; a 409 with `players_online` means it needs `confirmPlayers`. */
  applyPlugins: (token: string, name: string, confirmPlayers: boolean) =>
    call<ApplyResult>(`/api/v1/servers/${encodeURIComponent(name)}/plugins/apply`, {
      token,
      method: "POST",
      body: JSON.stringify({ confirm_players: confirmPlayers }),
    }),
  listExports: (token: string, name: string) =>
    call<WorldExportList>(`/api/v1/servers/${encodeURIComponent(name)}/exports`, { token }),
  /** 202 with the export `queued`; no area means the default box around spawn. */
  startExport: (token: string, name: string, area: ExportArea | null) =>
    call<WorldExport>(`/api/v1/servers/${encodeURIComponent(name)}/exports`, {
      token,
      method: "POST",
      body: JSON.stringify(area ? { area } : {}),
    }),
  getExport: (token: string, name: string, id: string) =>
    call<WorldExport>(`/api/v1/servers/${encodeURIComponent(name)}/exports/${encodeURIComponent(id)}`, { token }),
  deleteExport: (token: string, name: string, id: string) =>
    call<void>(`/api/v1/servers/${encodeURIComponent(name)}/exports/${encodeURIComponent(id)}`, { token, method: "DELETE" }),
  exportLink: (token: string, name: string, id: string) =>
    call<ExportLink>(`/api/v1/servers/${encodeURIComponent(name)}/exports/${encodeURIComponent(id)}/link`, {
      token,
      method: "POST",
    }),
  /** 404 when there is no picture and none was asked for; 503 while thumbnails are switched off. */
  getThumbnail: (token: string, name: string) =>
    call<WorldThumbnail>(`/api/v1/servers/${encodeURIComponent(name)}/thumbnail`, { token }),
  /** 202 with `queued`; 409 while one is being drawn; 429 { retry_after } at the daily limit. */
  refreshThumbnail: (token: string, name: string) =>
    call<WorldThumbnail>(`/api/v1/servers/${encodeURIComponent(name)}/thumbnail`, { token, method: "POST" }),
  me: (token: string) => call<Me>("/api/v1/me", { token }),
  submitFeedback: (token: string, body: FeedbackRequest) =>
    call<Feedback>("/api/v1/feedback", { token, method: "POST", body: JSON.stringify(body) }),
  listFeedback: (token: string, status: FeedbackFilter) =>
    call<Feedback[]>(`/api/v1/feedback?status=${status}`, { token }),
  setFeedbackStatus: (token: string, id: number, status: FeedbackStatus) =>
    call<Feedback>(`/api/v1/feedback/${id}`, { token, method: "PATCH", body: JSON.stringify({ status }) }),
};

/**
 * Whether dsh-api has Arbor on (RFC 0045), read from its catalogue route: answered means on
 * (with the mods, or none when the catalogue is unreadable), 404 or no answer means off.
 */
export async function arborOffer(): Promise<ArborCatalogMod[] | null> {
  try {
    return await api.arborCatalogue();
  } catch (error) {
    return error instanceof ApiError && error.status === 503 ? [] : null;
  }
}
