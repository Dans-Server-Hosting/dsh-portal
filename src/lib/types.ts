// Shapes of what dsh-api returns. Kept in one place so the pages, the
// route handlers and the mock all agree on the contract.

// `provisioning` is what POST /api/v1/servers answers with (202) while the
// server is being set up; `stopped` is a game process that exited while its
// pod stayed up (Stop in the dashboard, or a crash), which Wake starts again.
export type ServerState = "provisioning" | "asleep" | "waking" | "awake" | "stopped" | "failed";

/** States in which Wake does something (dsh-api treats the rest as a no-op). */
export const WAKEABLE_STATES: readonly ServerState[] = ["asleep", "stopped", "failed"];

// Exactly what dsh-api's GET /api/v1/limits returns.
export interface Limits {
  servers_per_tenant: number;
  heap_gb: number;
  memory_limit_gib: number;
  world_quota_gib: number;
  idle_minutes: number;
  max_awake_servers: number;
  max_registered_servers: number;
  archive_after_days: number;
  backup_retention_days: number;
  minecraft_version: string;
  // World export (RFC 0021); present whether or not the feature is switched on.
  export_default_size?: number;
  export_max_size?: number;
  export_daily_limit?: number;
  export_retention_hours?: number;
  // World thumbnails (RFC 0034): "off" or "manual"; absent on an older dsh-api.
  thumbnail_mode?: "off" | "manual";
  thumbnail_daily_limit?: number;
}

// Exactly what dsh-api's GET /api/v1/default-plugins returns: the plugins
// every new server is installed with, in install order. `description` is
// empty and `project_url` null for a plugin the API does not know.
export interface DefaultPlugin {
  name: string;
  version: string;
  description: string;
  download_url: string;
  project_url: string | null;
}

// A server is one type, fixed at creation (RFC 0045). dsh-api leaves the
// Arbor fields out while DSH_ARBOR is off, and the portal reads a missing
// `server_type` as "spigot".
export type ServerType = "spigot" | "arbor";

export interface ArborModRef {
  id: string;
  version?: string;
}

export interface Server {
  name: string;
  hostname: string;
  dashboard_url: string;
  state: ServerState;
  last_woken: string | null;
  players_online: number | null;
  motd: string;
  server_type?: ServerType;
  game_version?: string;
  /** dsh-link, the companion mod: opt-in per server (contract: link_enabled). */
  link_enabled?: boolean;
  /** Data shared across the tenant's servers (homes, warps, chat); needs dsh-link. */
  shared_enabled?: boolean;
  arbor_mods?: ArborModRef[];
}

/**
 * Returned once, by POST /api/v1/servers (202, state `provisioning`), and
 * never again: the password is not stored anywhere the portal can read.
 */
export interface CreatedServer extends Server {
  admin_password?: string;
}

export interface CreateServerRequest {
  name: string;
  motd?: string;
  operator_username?: string;
  /** Only sent for Arbor; omitted means spigot. */
  server_type?: ServerType;
  /** Catalogue ids of the chosen Arbor mods, as the browser sends them to the portal. */
  arbor_mods?: string[];
}

/** What the portal sends dsh-api: the chosen mods pinned from the catalogue by the portal's server side. */
export type CreateServerPayload = Omit<CreateServerRequest, "arbor_mods"> & {
  arbor_mods?: { id: string; url: string; sha256: string }[];
};

export interface ApiErrorBody {
  message: string;
  /**
   * On a 409 from POST /api/v1/servers while another create is still
   * provisioning: the name of the server being created.
   */
  server?: string;
  /** On a 409 from POST .../plugins/apply: how many players a restart would disconnect. */
  players_online?: number;
  /** On a 429 from POST .../exports: seconds until another export is allowed. */
  retry_after?: number;
}

// ---- World export as 3D (RFC 0021) ----

export type ExportStatus = "queued" | "running" | "ready" | "failed";
export type ExportPhase = "starting" | "copying" | "exporting" | "preview" | "packaging";
/**
 * `at_rest`: copied while the server was asleep (exact). `live_stable`: copied
 * while it ran, and nothing changed during the copy. `live_changing`: it kept
 * saving during the copy, so a few chunks may be missing or out of date.
 */
export type ExportSnapshot = "at_rest" | "live_stable" | "live_changing";

/** An X/Z box in block coordinates, corners inclusive; every height is exported. */
export interface ExportArea {
  x1: number;
  z1: number;
  x2: number;
  z2: number;
}

export interface ExportStats {
  blocks_scanned: number;
  instances: number;
  zip_bytes: number;
  preview_bytes: number;
}

export interface WorldExport {
  id: string;
  server: string;
  status: ExportStatus;
  phase: ExportPhase | null;
  /** null until the box around spawn has been worked out. */
  area: ExportArea | null;
  custom_area: boolean;
  snapshot: ExportSnapshot | null;
  created_at: string;
  finished_at: string | null;
  expires_at: string | null;
  error: string | null;
  stats: ExportStats | null;
}

/** GET /api/v1/servers/{name}/exports, newest first. */
export interface WorldExportList {
  exports: WorldExport[];
}

/** POST .../exports/{id}/link: a signed download URL that needs no session. */
export interface ExportLink {
  url: string;
  expires_at: string;
}

/** The usd-web files an export's preview is made of. */
export const PREVIEW_FILE_PATTERN = /^(index\.json|t\.-?\d+\.-?\d+\.[0-9a-f]+\.uwt)$/;

// ---- World thumbnails (RFC 0034) ----

export type ThumbnailStatus = "queued" | "running" | "ready" | "failed";

/** GET /api/v1/servers/{name}/thumbnail: the server's one small rotating picture. */
export interface WorldThumbnail {
  server: string;
  status: ThumbnailStatus;
  phase: string | null;
  error: string | null;
  requested_at: string;
  /** When the picture on disk was drawn; null while there is none. */
  rendered_at: string | null;
  /** A failed refresh keeps the previous picture, so this can be true while status is "failed". */
  has_picture: boolean;
  area?: ExportArea;
  snapshot?: ExportSnapshot;
  frames?: number;
  size?: [number, number];
}

/** The two files a thumbnail is served as; nothing else is proxied. */
export const THUMBNAIL_FILES = ["thumb.webp", "poster.png"] as const;
export type ThumbnailFile = (typeof THUMBNAIL_FILES)[number];

// ---- Plugin selection (RFC 0020) ----

// Exactly what dsh-api's GET /api/v1/catalog returns, one per installable
// plugin, sorted by title. `requires` are slugs installed alongside it.
export interface CatalogPlugin {
  slug: string;
  title: string;
  description: string;
  tags: string[];
  requires: string[];
  version: string;
  icon_url: string | null;
  project_url: string | null;
}

/**
 * `installed`: on disk since the last start. `pending`: waits for the next
 * start. `failed…`: the last start could not install it (the text says why).
 */
export type PluginStatus = "installed" | "pending" | string;

export interface ServerPlugin {
  slug: string;
  title: string;
  version: string;
  /** "default" (came with the server), "tenant" (chosen) or "dependency" (installed for another plugin). */
  added_by: "default" | "tenant" | "dependency" | string;
  requires: string[];
  /** Selected plugins that need this one; while any do, it cannot be removed. */
  required_by: string[];
  status: PluginStatus;
}

// GET /api/v1/servers/{name}/plugins. `pending` is true while the selection
// differs from what the server last started with.
export interface ServerPlugins {
  server: string;
  state: ServerState;
  players_online: number | null;
  pending: boolean;
  plugins: ServerPlugin[];
}

/** PUT .../plugins/{slug}: everything newly selected, the plugin first. */
export interface AddedPlugins extends ServerPlugins {
  added: string[];
}

/** DELETE .../plugins/{slug}: dependencies nothing needs any more, offered for removal. */
export interface RemovedPlugin extends ServerPlugins {
  removed: string;
  unused_dependencies: string[];
}

/** POST .../plugins/apply (202). */
export interface ApplyResult {
  applies: "next_start" | "restarting";
}

/** What the portal accepts from its own change-password form. */
export interface ChangePasswordRequest {
  currentPassword: string;
  newPassword: string;
}

/** Who the token belongs to, from GET /api/v1/me. */
export interface Me {
  username: string;
  is_admin: boolean;
}

export type FeedbackStatus = "new" | "read";
export type FeedbackFilter = FeedbackStatus | "all";

export interface Feedback {
  id: number;
  username: string;
  message: string;
  /** The portal path the user was on when they opened the form, if known. */
  page: string | null;
  created_at: string;
  status: FeedbackStatus;
}

export interface FeedbackRequest {
  message: string;
  page?: string;
}

export const FEEDBACK_MAX_LENGTH = 4000;

export function isFeedbackFilter(value: unknown): value is FeedbackFilter {
  return value === "new" || value === "read" || value === "all";
}

/**
 * Only a path on this portal is worth recording as the page feedback came
 * from: no other origins, no protocol-relative tricks.
 */
export function portalPathOrNull(value: unknown): string | null {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || value.length > 200) return null;
  return value;
}

/** Server names as dsh-api validates them (and the UI pre-checks them). */
export const SERVER_NAME_PATTERN = /^[a-z][a-z0-9-]{1,30}$/;
export const SERVER_NAME_FORBIDDEN_SUBSTRING = "omcsi";

export function serverNameProblem(name: string): string | null {
  if (!SERVER_NAME_PATTERN.test(name)) {
    return "Use 2-31 lowercase letters, digits or hyphens, starting with a letter.";
  }
  if (name.includes(SERVER_NAME_FORBIDDEN_SUBSTRING)) {
    return `The name must not contain "${SERVER_NAME_FORBIDDEN_SUBSTRING}".`;
  }
  return null;
}

// ---- Arbor live status and dsh-link settings (RFC 0045) ----

/**
 * What the dsh-link mod last reported (inside GET /api/v1/servers/{name}/live).
 * No player names or ids. `at` is when dsh-api received it.
 */
export interface LinkStatus {
  at: string;
  players_online: number;
  players_max: number | null;
  tps: number | null;
  mspt: number | null;
  uptime_s: number | null;
  empty_since: string | null;
  last_save: string | null;
}

/**
 * GET /api/v1/servers/{name}/live, and what PUT .../link answers: the toggles, the
 * latest status and `fresh` (a report arrived recently; false while asleep).
 * The Discord webhook is a secret: only whether it is set, and its id, come back.
 */
export interface LinkLive {
  server: string;
  server_type: ServerType;
  game_version: string;
  link_enabled: boolean;
  shared_enabled: boolean;
  events_webhook: { set: boolean; hint: string | null };
  fresh: boolean;
  status: LinkStatus | null;
}

/** The body of PUT .../link; every field optional, `events_webhook_url: null` removes the webhook. */
export interface LinkUpdate {
  link_enabled?: boolean;
  shared_enabled?: boolean;
  events_webhook_url?: string | null;
}

/**
 * An Arbor mod as dsh-api serves the catalogue (GET /v1/arbor/catalogue, from
 * Arborworks/catalogue's catalogue.json). The browser sends only ids; the
 * portal's create handler pins each one's url and sha256 from this catalogue.
 */
export interface ArborCatalogMod {
  id: string;
  name: string;
  description: string;
  version: string;
  url: string;
  sha256: string;
  requires_arbor?: string;
  game_version?: string;
}

export const PLAYER_UUID_RE = /^[0-9a-fA-F]{8}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{12}$/;
