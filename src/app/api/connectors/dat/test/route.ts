import { datConnectorStatus, datCredentials } from "@/lib/dat";

export const dynamic = "force-dynamic";

const memory = globalThis as unknown as {
  datTestAt?: number;
  datTestResult?: Awaited<ReturnType<typeof datConnectorStatus>>;
};

export async function POST() {
  const creds = datCredentials();
  if (!creds.configured) {
    const dat = await datConnectorStatus(false);
    return Response.json({ dat, probed: false }, { headers: { "cache-control": "no-store" } });
  }

  const now = Date.now();
  if (memory.datTestResult && memory.datTestAt && now - memory.datTestAt < 15_000) {
    return Response.json({ dat: memory.datTestResult, probed: true, cached: true }, { headers: { "cache-control": "no-store" } });
  }

  const dat = await datConnectorStatus(true);
  memory.datTestAt = now;
  memory.datTestResult = dat;
  return Response.json({ dat, probed: true }, { headers: { "cache-control": "no-store" } });
}
