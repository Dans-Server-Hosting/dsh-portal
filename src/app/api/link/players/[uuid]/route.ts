import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { api } from "@/lib/api";
import { withSession } from "@/lib/proxy";
import { PLAYER_UUID_RE } from "@/lib/types";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ uuid: string }> };

export async function DELETE(_request: NextRequest, { params }: Params) {
  const { uuid } = await params;
  if (!PLAYER_UUID_RE.test(uuid)) {
    return NextResponse.json({ message: "That is not a player ID (a UUID like 069a79f4-44e9-4726-a5be-fca90e38aaf5)." }, { status: 422 });
  }
  return withSession((token) => api.deletePlayerData(token, uuid));
}
