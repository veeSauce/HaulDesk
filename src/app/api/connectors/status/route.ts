import { datConnectorStatus } from "@/lib/dat";

export const dynamic = "force-dynamic";

export async function GET() {
  const dat = await datConnectorStatus(false);
  return Response.json(
    {
      connectors: [dat],
      dat,
    },
    { headers: { "cache-control": "no-store" } },
  );
}
