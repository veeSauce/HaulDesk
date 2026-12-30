import { submitTruckSmarterCode } from "@/lib/trucksmarter-session";
import { withViewer } from "@/lib/viewer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  return withViewer(request, async () => {
    try {
      const body = (await request.json()) as { code?: string };
      const code = String(body.code ?? "").trim().slice(0, 16);
      body.code = "";
      if (!/^[A-Za-z0-9-]{4,16}$/.test(code)) {
        return Response.json({ error: "Enter the TruckSmarter verification code." }, { status: 400, headers: { "cache-control": "private, no-store" } });
      }
      const status = await submitTruckSmarterCode(code);
      return Response.json({ status }, { headers: { "cache-control": "private, no-store" } });
    } catch {
      return Response.json({ error: "Could not submit the TruckSmarter verification code." }, { status: 400, headers: { "cache-control": "private, no-store" } });
    }
  });
}
