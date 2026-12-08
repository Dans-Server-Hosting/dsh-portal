import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { api } from "@/lib/api";
import { jsonObject, withSession } from "@/lib/proxy";
import type { LinkUpdate } from "@/lib/types";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ name: string }> };

export async function PUT(request: NextRequest, { params }: Params) {
  const { name } = await params;
  const body = await jsonObject(request);
  if (!body) return NextResponse.json({ message: "The request body must be JSON." }, { status: 400 });
  const update: LinkUpdate = {};
  if (typeof body.link_enabled === "boolean") update.link_enabled = body.link_enabled;
  if (typeof body.shared_enabled === "boolean") update.shared_enabled = body.shared_enabled;
  // Write-only Discord webhook: a string sets or replaces it, null removes it.
  if (body.events_webhook_url === null) update.events_webhook_url = null;
  else if (typeof body.events_webhook_url === "string") update.events_webhook_url = body.events_webhook_url.trim();
  return withSession((token) => api.setLink(token, name, update));
}
