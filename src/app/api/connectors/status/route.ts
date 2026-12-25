import { datConnectorStatus } from "@/lib/dat";
import { eldConnectorStatus } from "@/lib/eld";

export const dynamic = "force-dynamic";

export async function GET() {
  const [dat, eld] = await Promise.all([datConnectorStatus(false), eldConnectorStatus(false)]);
  return Response.json(
    {
      connectors: [dat, eld],
      dat,
      eld,
    },
    { headers: { "cache-control": "no-store" } },
  );
}
