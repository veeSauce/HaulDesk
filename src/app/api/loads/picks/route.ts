import { listPickedLoads, pickMailStatus } from "@/lib/picks";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const [picks, mail] = await Promise.all([listPickedLoads(), Promise.resolve(pickMailStatus())]);
    return Response.json(
      { picks, mailConfigured: mail.configured, mailNote: mail.note, mailChecklist: mail.checklist },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Could not load picked loads" }, { status: 500 });
  }
}
