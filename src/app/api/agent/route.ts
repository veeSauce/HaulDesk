import { runAgent } from "@/lib/agent";
import { recentEvents } from "@/lib/ops";
import { withViewer } from "@/lib/viewer";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  const events = await recentEvents(40);
  return Response.json({ events }, { headers: { "cache-control": "no-store" } });
}

export async function POST(request: Request) {
  return withViewer(request, async () => {
    try {
      const body = (await request.json()) as { query?: string };
      const query = (body.query ?? "").trim().slice(0, 400);
      if (!query) return Response.json({ error: "query is required" }, { status: 400 });
      const result = await runAgent(query);
      return Response.json(result, { headers: { "cache-control": "no-store" } });
    } catch (error) {
      return Response.json({ error: error instanceof Error ? error.message : "Agent failed" }, { status: 500 });
    }
  });
}
