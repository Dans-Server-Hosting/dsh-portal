"use client";
import { useCallback, useEffect, useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import Chip from "@mui/material/Chip";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogContentText from "@mui/material/DialogContentText";
import DialogTitle from "@mui/material/DialogTitle";
import FormControlLabel from "@mui/material/FormControlLabel";
import Stack from "@mui/material/Stack";
import Switch from "@mui/material/Switch";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { explain, PortalError, portalFetch } from "@/lib/client";
import { relativeTime } from "@/lib/time";
import { usePolling } from "@/lib/usePolling";
import { PLAYER_UUID_RE, type LinkSettings, type LinkStatus, type Server } from "@/lib/types";
import catalog from "@/data/arbor-mods.json";

/** The privacy text shown beside the two switches (RFC 0045, "Privacy"). */
export const LINK_PRIVACY_TEXT =
  "dsh-link sends this service the player count, server speed (TPS), the time of the last save, and join, leave, death and advancement events with the player's name and ID. It never sends IP addresses. Status is kept for 24 hours and events for 30 days.";
export const SHARED_PRIVACY_TEXT =
  "Shared data lets your servers share homes, warps, chat and player profiles with each other, and nobody else. It is kept until you delete a player's data below or delete the servers.";

function Stat({ label, value, testId }: { label: string; value: string; testId: string }) {
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography variant="caption" color="text.secondary" sx={{ display: "block", fontWeight: 600 }}>
        {label}
      </Typography>
      <Typography variant="body1" data-testid={testId} sx={{ overflowWrap: "anywhere" }}>
        {value}
      </Typography>
    </Box>
  );
}

function when(iso: string | null, none: string): string {
  if (!iso) return none;
  return Number.isNaN(new Date(iso).getTime()) ? iso : relativeTime(iso);
}

function StatusCard({ server }: { server: Server }) {
  const base = `/api/servers/${encodeURIComponent(server.name)}/link/status`;
  // 404 means "nothing reported yet" and is not an error worth a banner.
  const load = useCallback(async (): Promise<LinkStatus | null> => {
    try {
      return await portalFetch<LinkStatus>(base);
    } catch (e) {
      if (e instanceof PortalError && (e.status === 404 || e.status === 403)) return null;
      throw e;
    }
  }, [base]);
  const { data: status, refresh } = usePolling(load, null as LinkStatus | null, 15_000);
  // Fetch at once, and again when the server wakes or the link is switched, rather than after the first interval.
  useEffect(() => {
    void refresh();
  }, [refresh, server.state, server.link_enabled]);

  let body: React.ReactNode;
  if (!server.link_enabled) {
    body = (
      <Typography variant="body2" color="text.secondary" data-testid="arbor-status-off">
        Live status is off. Turn on dsh-link below to see players, speed and the last save here.
      </Typography>
    );
  } else if (!status) {
    body = (
      <Typography variant="body2" color="text.secondary" data-testid="arbor-status-none">
        {server.state === "awake"
          ? "Waiting for the server to report. This takes about half a minute after it starts."
          : "No status while the server is asleep. It reports a moment after it wakes."}
      </Typography>
    );
  } else {
    body = (
      <Box
        sx={{ display: "grid", gridTemplateColumns: { xs: "1fr 1fr", sm: "repeat(4, 1fr)" }, gap: 2 }}
        data-testid="arbor-status-values"
      >
        <Stat label="Players online" value={`${status.players_online} of ${status.players_max}`} testId="arbor-players" />
        <Stat label="TPS" value={status.tps === null ? "unknown" : status.tps.toFixed(1)} testId="arbor-tps" />
        <Stat label="Last save" value={when(status.last_save, "not yet")} testId="arbor-last-save" />
        <Stat
          label="Empty since"
          value={status.empty_since ? when(status.empty_since, "") : status.players_online > 0 ? "not empty" : "just now"}
          testId="arbor-empty-since"
        />
      </Box>
    );
  }
  return (
    <Card data-testid="arbor-status">
      <CardContent>
        <Stack spacing={1.5}>
          <Typography variant="subtitle2" component="h2">
            Live status
          </Typography>
          {body}
        </Stack>
      </CardContent>
    </Card>
  );
}

function LinkCard({ server, onChanged }: { server: Server; onChanged: (patch: Partial<LinkSettings>) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const link = !!server.link_enabled;
  const shared = !!server.shared_enabled;

  async function save(patch: Partial<LinkSettings>) {
    setBusy(true);
    setError(null);
    try {
      const saved = await portalFetch<LinkSettings>(`/api/servers/${encodeURIComponent(server.name)}/link`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      onChanged(saved);
    } catch (e) {
      setError(explain(e, "link"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card data-testid="arbor-link">
      <CardContent>
        <Stack spacing={1.5}>
          <Typography variant="subtitle2" component="h2">
            dsh-link
          </Typography>
          {error && <Alert severity="error">{error}</Alert>}
          <Box>
            <FormControlLabel
              control={
                <Switch
                  checked={link}
                  disabled={busy}
                  onChange={(e) => void save(e.target.checked ? { link_enabled: true } : { link_enabled: false, shared_enabled: false })}
                  slotProps={{ input: { "data-testid": "link-toggle" } as React.InputHTMLAttributes<HTMLInputElement> }}
                />
              }
              label="Connect this server to the portal"
            />
            <Typography variant="body2" color="text.secondary" data-testid="link-privacy">
              {LINK_PRIVACY_TEXT}
            </Typography>
          </Box>
          <Box>
            <FormControlLabel
              control={
                <Switch
                  checked={shared}
                  disabled={busy || !link}
                  onChange={(e) => void save({ shared_enabled: e.target.checked })}
                  slotProps={{ input: { "data-testid": "shared-toggle" } as React.InputHTMLAttributes<HTMLInputElement> }}
                />
              }
              label="Share data between my servers"
            />
            <Typography variant="body2" color="text.secondary" data-testid="shared-privacy">
              {SHARED_PRIVACY_TEXT}
              {!link && " Turn on dsh-link first."}
            </Typography>
          </Box>
          <DeletePlayerData />
        </Stack>
      </CardContent>
    </Card>
  );
}

function DeletePlayerData() {
  const [uuid, setUuid] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const valid = PLAYER_UUID_RE.test(uuid.trim());

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await portalFetch<void>(`/api/link/players/${encodeURIComponent(uuid.trim())}`, { method: "DELETE" });
      setDone(`Deleted every shared record of ${uuid.trim()}.`);
      setUuid("");
      setOpen(false);
    } catch (e) {
      setError(explain(e, "link"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Box data-testid="delete-player-data">
      <Typography variant="subtitle2" component="h3" gutterBottom>
        Delete a player&apos;s shared data
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        Removes the player&apos;s homes, profile and other shared records from all of your servers. It cannot be undone.
        Enter the player&apos;s UUID.
      </Typography>
      {done && (
        <Alert severity="success" sx={{ mb: 1 }} data-testid="player-data-deleted" onClose={() => setDone(null)}>
          {done}
        </Alert>
      )}
      <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
        <TextField
          label="Player UUID"
          value={uuid}
          onChange={(e) => {
            setUuid(e.target.value);
            setDone(null);
          }}
          size="small"
          fullWidth
          error={uuid.trim() !== "" && !valid}
          helperText={uuid.trim() !== "" && !valid ? "A UUID looks like 069a79f4-44e9-4726-a5be-fca90e38aaf5." : " "}
          inputProps={{ "data-testid": "player-uuid-input", autoCapitalize: "none", autoCorrect: "off", spellCheck: false }}
        />
        <Button
          variant="outlined"
          color="error"
          disabled={!valid}
          onClick={() => setOpen(true)}
          data-testid="player-data-delete"
          sx={{ alignSelf: { sm: "flex-start" }, whiteSpace: "nowrap" }}
        >
          Delete data
        </Button>
      </Stack>
      <Dialog open={open} onClose={busy ? undefined : () => setOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>Delete this player&apos;s shared data?</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ overflowWrap: "anywhere" }}>
            Every shared record of {uuid.trim()} on all of your servers will be deleted. This cannot be undone.
          </DialogContentText>
          {error && (
            <Alert severity="error" sx={{ mt: 2 }}>
              {error}
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void confirm()} color="error" variant="contained" disabled={busy} data-testid="player-data-confirm">
            {busy ? "Deleting…" : "Delete"}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

function ModsCard({ server }: { server: Server }) {
  const titles = new Map(catalog.map((m) => [m.id, m.title]));
  const mods = server.arbor_mods ?? [];
  return (
    <Card data-testid="arbor-mods">
      <CardContent>
        <Typography variant="subtitle2" component="h2" gutterBottom>
          Mods
        </Typography>
        {mods.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            No mods installed.
          </Typography>
        ) : (
          <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap" }}>
            {mods.map((m) => (
              <Chip key={m.id} label={`${titles.get(m.id) ?? m.id}${m.version ? ` ${m.version}` : ""}`} size="small" />
            ))}
          </Stack>
        )}
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1 }}>
          Runs Minecraft {server.game_version ?? "26.3"} with Arbor mods. Players need a matching {server.game_version ?? "26.3"} client.
        </Typography>
      </CardContent>
    </Card>
  );
}

/** The Arbor-only part of the server page (RFC 0045): mods, live status, dsh-link switches. */
export default function ArborSection({ server, onSettings }: { server: Server; onSettings: (patch: Partial<LinkSettings>) => void }) {
  return (
    <Stack spacing={2} data-testid="arbor-section">
      <ModsCard server={server} />
      <StatusCard server={server} />
      <LinkCard server={server} onChanged={onSettings} />
    </Stack>
  );
}
