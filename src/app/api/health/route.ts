import { sql } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  const rows = await sql<{ now: string }>("select now() as now");
  return Response.json({ ok: true, db: Boolean(rows[0]), time: rows[0]?.now ?? null });
}
