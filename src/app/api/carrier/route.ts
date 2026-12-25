import { lookupCarrier } from "@/lib/fmcsa";
import { logEvent } from "@/lib/ops";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const q = (url.searchParams.get("q") ?? "").slice(0, 32);
  const type = url.searchParams.get("type");
  const hint = type === "mc" || type === "usdot" ? type : undefined;
  try {
    const record = await lookupCarrier(q, hint);
    await logEvent(
      "fmcsa",
      record.found
        ? `Carrier lookup ${record.legalName}: USDOT ${record.usdotStatus}; authority ${record.operatingAuthority || "n/a"}; OOS ${record.outOfServiceDate}.`
        : `Carrier lookup found no SAFER record for ${q}.`,
      record.redFlags.length ? "warning" : "info",
    );
    return Response.json(record, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Lookup failed" }, { status: 400 });
  }
}
