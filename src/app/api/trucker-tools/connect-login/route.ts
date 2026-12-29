import { startTruckerToolsLogin } from "@/lib/trucker-tools-session";
import { withViewer } from "@/lib/viewer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  return withViewer(request, async () => {
  try {
    const body = (await request.json()) as { email?: string; username?: string; password?: string };
    const email = String(body.email ?? body.username ?? "").trim().slice(0, 200);
    const password = String(body.password ?? "");
    body.password = "";
    if (!email || !password || password.length > 200) {
      return Response.json({ error: "Enter the Trucker Tools email and password." }, { status: 400, headers: { "cache-control": "private, no-store" } });
    }
    const status = await startTruckerToolsLogin(email, password);
    return Response.json({ status }, { status: 202, headers: { "cache-control": "private, no-store" } });
  } catch {
    return Response.json({ error: "Could not start the Trucker Tools login." }, { status: 400, headers: { "cache-control": "private, no-store" } });
  }
  });
}
