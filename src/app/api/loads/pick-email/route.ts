import { pickLoadAndEmail } from "@/lib/picks";
import type { PickRecipientMode } from "@/lib/pick-email";
import type { LoadRecord } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      load?: LoadRecord;
      driverId?: string;
      mode?: PickRecipientMode;
      recipients?: unknown;
      subject?: string;
      body?: string;
    };
    const result = await pickLoadAndEmail(body);
    return Response.json(result, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Could not pick load" }, { status: 400 });
  }
}
