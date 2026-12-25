import { eldConnectorStatus } from "@/lib/eld";

export const dynamic = "force-dynamic";

const memory = globalThis as unknown as {
  eldTestAt?: number;
  eldTestResult?: Awaited<ReturnType<typeof eldConnectorStatus>>;
};

export async function POST() {
  const current = await eldConnectorStatus(false);
  if (!current.configured) {
    return Response.json({ eld: current, probed: false }, { headers: { "cache-control": "no-store" } });
  }
  const now = Date.now();
  if (memory.eldTestResult && memory.eldTestAt && now - memory.eldTestAt < 15_000) {
    return Response.json({ eld: memory.eldTestResult, probed: true, cached: true }, { headers: { "cache-control": "no-store" } });
  }
  const eld = await eldConnectorStatus(true);
  memory.eldTestAt = now;
  memory.eldTestResult = eld;
  return Response.json({ eld, probed: true }, { headers: { "cache-control": "no-store" } });
}
