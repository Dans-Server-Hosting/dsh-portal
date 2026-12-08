"use client";
import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import { portalFetch } from "@/lib/client";
import { usePolling } from "@/lib/usePolling";
import type { ArborCatalogMod, DefaultPlugin, Limits, Server, ServerPlugins, WorldExport, WorldThumbnail } from "@/lib/types";
import ArborSection from "./ArborSection";
import { DefaultPluginList } from "./DefaultPlugins";
import PluginsSection from "./PluginsSection";
import ServerActions from "./ServerActions";
import ServerAddress from "./ServerAddress";
import StatePill from "./StatePill";
import WorldExportSection from "./WorldExportSection";
import WorldThumbnailSection from "./WorldThumbnail";

function describeState(server: Server): string {
  switch (server.state) {
    case "provisioning":
      return "Being set up. This usually takes about a minute; the page updates by itself.";
    case "waking":
      return "Waking up; joinable in under a minute";
    case "awake":
      return `Awake${server.players_online !== null ? `, ${server.players_online} player${server.players_online === 1 ? "" : "s"} online` : ""}`;
    case "stopped":
      return "Stopped. The game was stopped from the dashboard or it crashed; press Wake to start it again.";
    case "failed":
      return "Failed to start. Try Wake again, or check the dashboard.";
    default:
      return "Asleep. It wakes when a player joins, or when Wake is pressed.";
  }
}

function formatWhen(iso: string | null): string {
  if (!iso) return "never";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "140px 1fr" }, gap: { xs: 0.25, sm: 2 }, alignItems: "center" }}>
      <Typography variant="body2" color="text.secondary" sx={{ fontWeight: 600 }}>
        {label}
      </Typography>
      <Box sx={{ minWidth: 0 }}>{children}</Box>
    </Box>
  );
}

export default function ServerDetail({
  initial,
  defaultPlugins = [],
  plugins = null,
  exports = null,
  limits = null,
  thumbnail = null,
  arborCatalogue = [],
}: {
  initial: Server;
  defaultPlugins?: DefaultPlugin[];
  /** The server's plugin selection; null while dsh-api has plugin selection switched off. */
  plugins?: ServerPlugins | null;
  /** The server's world exports; null while dsh-api has world export switched off (RFC 0021). */
  exports?: WorldExport[] | null;
  limits?: Limits | null;
  /** The world thumbnail (RFC 0034): null while switched off; `view` is null while there is no picture yet. */
  thumbnail?: { view: WorldThumbnail | null } | null;
  /** Names for the mods of an Arbor server (RFC 0045); ids are shown without it. */
  arborCatalogue?: ArborCatalogMod[];
}) {
  const router = useRouter();
  const load = useCallback(() => portalFetch<Server>(`/api/servers/${encodeURIComponent(initial.name)}`), [initial.name]);
  const { data: server, setData, error: pollError, updatedAt } = usePolling(load, initial);
  const [actionError, setActionError] = useState<string | null>(null);
  // Arbor servers (RFC 0045) have mods, not plugins. The field is absent while DSH_ARBOR is off.
  const isArbor = server.server_type === "arbor";

  return (
    <Stack spacing={2}>
      <Button component={Link} href="/servers" startIcon={<ArrowBackIcon />} size="small" sx={{ alignSelf: "flex-start" }}>
        All servers
      </Button>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, flexWrap: "wrap" }}>
        <Typography variant="h1" component="h1" sx={{ overflowWrap: "anywhere", minWidth: 0 }}>
          {server.name}
        </Typography>
        <StatePill state={server.state} />
      </Box>
      {server.motd && (
        <Typography color="text.secondary" sx={{ overflowWrap: "anywhere" }}>
          {server.motd}
        </Typography>
      )}
      {actionError && (
        <Alert severity="error" onClose={() => setActionError(null)}>
          {actionError}
        </Alert>
      )}
      {pollError && <Alert severity="warning">Could not refresh just now; showing the last known state.</Alert>}
      <Card>
        <CardContent>
          <Stack spacing={2}>
            <Row label="Address">
              <ServerAddress hostname={server.hostname} />
            </Row>
            <Row label="State">
              <Typography variant="body2" data-testid="state-description">
                {describeState(server)}
              </Typography>
            </Row>
            {isArbor && (
              <Row label="Type">
                <Typography variant="body2" data-testid="server-type">
                  Arbor (mods), Minecraft {server.game_version ?? "26.3"}
                </Typography>
              </Row>
            )}
            <Row label="Last woken">
              <Typography variant="body2" data-testid="last-woken">
                {formatWhen(server.last_woken)}
              </Typography>
            </Row>
            <Row label="Dashboard">
              <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
                <a href={server.dashboard_url} target="_blank" rel="noopener noreferrer">
                  {server.dashboard_url}
                </a>
              </Typography>
            </Row>
          </Stack>
        </CardContent>
      </Card>
      {thumbnail && <WorldThumbnailSection server={server.name} initial={thumbnail.view} />}
      {isArbor && <ArborSection server={server} catalogue={arborCatalogue} />}
      {isArbor ? null : plugins ? (
        <PluginsSection initial={plugins} />
      ) : defaultPlugins.length > 0 && (
        <Card>
          <CardContent>
            <Typography variant="subtitle2" component="h2" gutterBottom>
              Installed by default
            </Typography>
            <DefaultPluginList plugins={defaultPlugins} />
            <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1 }}>
              Every server on the service starts with these. Add or remove plugins from the dashboard.
            </Typography>
          </CardContent>
        </Card>
      )}
      {exports && <WorldExportSection server={server.name} initial={exports} limits={limits} />}
      <ServerActions
        server={server}
        size="medium"
        onChanged={setData}
        onDeleted={() => router.push("/servers?deleted=" + encodeURIComponent(server.name))}
        onError={setActionError}
      />
      <Typography variant="caption" color="text.secondary">
        {updatedAt ? `Refreshed ${updatedAt.toLocaleTimeString()}` : "Refreshes automatically every 10 seconds"}
      </Typography>
    </Stack>
  );
}
