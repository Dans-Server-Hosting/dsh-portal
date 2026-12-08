import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { api } from "@/lib/api";
import { jsonObject, withSession } from "@/lib/proxy";
import type { LinkSettings } from "@/lib/types";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ name: string }> };

export async function PATCH(request: NextRequest, { params }: Params) {
  const { name } = await params;
  const body = await jsonObject(request);
  if (!body) return NextResponse.json({ message: "The request body must be JSON." }, { status: 400 });
  const settings: Partial<LinkSettings> = {};
  if (typeof body.link_enabled === "boolean") settings.link_enabled = body.link_enabled;
  if (typeof body.shared_enabled === "boolean") settings.shared_enabled = body.shared_enabled;
  return withSession((token) => api.setLink(token, name, settings));
}
