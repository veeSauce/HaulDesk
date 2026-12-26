import { sendPickTestEmail } from "@/lib/picks";
import type { LoadRecord } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      load?: LoadRecord;
      driverId?: string;
      testEmail?: string;
      subject?: string;
      body?: string;
    };
    const result = await sendPickTestEmail(body);
    return Response.json(result, { status: result.sent || !result.mailConfigured ? 200 : 400, headers: { "cache-control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Could not send test email" }, { status: 400 });
  }
}
