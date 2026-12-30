import { connectBoard } from "@/lib/board-session";
import { loadBoardById } from "@/lib/load-boards";
import { startTruckerToolsLogin } from "@/lib/trucker-tools-session";
import { startTruckSmarterLogin } from "@/lib/trucksmarter-session";
import { withViewer } from "@/lib/viewer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  return withViewer(request, async () => {
  try {
    const body = (await request.json()) as { id?: string; username?: string; email?: string; password?: string };
    const id = String(body.id ?? "").trim();
    const username = String(body.username ?? body.email ?? "").trim().slice(0, 200);
    const password = String(body.password ?? "");
    body.password = "";
    const board = loadBoardById(id);
    if (!board || board.access !== "login") {
      return Response.json({ error: "Choose a login-required load board." }, { status: 400, headers: { "cache-control": "private, no-store" } });
    }
    if (!username || !password || password.length > 200) {
      return Response.json({ error: "Enter the board email or username and password." }, { status: 400, headers: { "cache-control": "private, no-store" } });
    }
    if (id === "truckertools") {
      const status = await startTruckerToolsLogin(username, password);
      return Response.json({ status }, { status: 202, headers: { "cache-control": "private, no-store" } });
    }
    if (id === "trucksmarter") {
      const status = await startTruckSmarterLogin(username, password);
      return Response.json({ status }, { status: 202, headers: { "cache-control": "private, no-store" } });
    }
    const status = await connectBoard(id, username, password);
    return Response.json({ status }, { headers: { "cache-control": "private, no-store" } });
  } catch {
    return Response.json({ error: "Could not start that load board sign-in." }, { status: 400, headers: { "cache-control": "private, no-store" } });
  }
  });
}
