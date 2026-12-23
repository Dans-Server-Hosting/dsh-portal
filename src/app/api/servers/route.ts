import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { api } from "@/lib/api";
import { jsonObject, withSession } from "@/lib/proxy";
import type { CreateServerPayload } from "@/lib/types";

export const dynamic = "force-dynamic";

export function GET() {
  return withSession((token) => api.listServers(token));
}

export async function POST(request: NextRequest) {
  const body = await jsonObject(request);
  if (!body) return NextResponse.json({ message: "The request body must be JSON." }, { status: 400 });
  const payload: CreateServerPayload = { name: typeof body.name === "string" ? body.name.trim() : "" };
  const motd = typeof body.motd === "string" ? body.motd.trim() : "";
  if (motd) payload.motd = motd;
  const operator = typeof body.operator_username === "string" ? body.operator_username.trim() : "";
  if (operator) payload.operator_username = operator;
  // Arbor (RFC 0045): the browser sends catalogue ids; the pinned URL and checksum come from
  // dsh-api's catalogue here, never from the browser.
  if (body.server_type === "arbor") {
    const wanted = Array.isArray(body.arbor_mods) ? body.arbor_mods.filter((id): id is string => typeof id === "string") : [];
    const catalogue = wanted.length > 0 ? await api.arborCatalogue().catch(() => null) : [];
    if (!catalogue) return NextResponse.json({ message: "The mod catalogue is not available right now. Try again in a moment." }, { status: 503 });
    const pinned = wanted.map((id) => catalogue.find((m) => m.id === id));
    // A 400, not a 422: the create form reads a 422 as a refused server name.
    if (pinned.some((m) => !m)) return NextResponse.json({ message: "One of the chosen mods is not in the catalogue any more." }, { status: 400 });
    payload.server_type = "arbor";
    payload.arbor_mods = pinned.slice(0, 50).map((m) => ({ id: m!.id, url: m!.url, sha256: m!.sha256 }));
  }
  // dsh-api answers 202 with the server in state `provisioning`; the browser
  // then watches GET /api/servers/{name} until it is awake.
  return withSession((token) => api.createServer(token, payload), 202);
}
