import { requireIdentity } from "../../../../../cursor/identity";
import { clearExtensionLoadBuckets, extensionLoadsPublic, replaceExtensionLoads, sanitizeExtensionLoad, setExtensionActive, type ExtensionSource } from "@/lib/extension-loads";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  const identity = await requireIdentity(request);
  if (identity instanceof Response) return identity;
  const body = (await request.json().catch(() => ({}))) as {
    loads?: unknown;
    sources?: unknown;
    extensionActive?: unknown;
    clear?: unknown;
    clearLoads?: unknown;
  };
  if (body.extensionActive === false || body.clear === true) {
    await setExtensionActive(identity.sub, false);
    return Response.json({ ok: true, accepted: 0, rejected: 0, loads: [], status: await extensionLoadsPublic(identity.sub) }, { headers: { "cache-control": "private, no-store" } });
  }
  if (body.clearLoads === true) {
    await clearExtensionLoadBuckets(identity.sub);
    return Response.json({ ok: true, accepted: 0, rejected: 0, loads: [], status: await extensionLoadsPublic(identity.sub) }, { headers: { "cache-control": "private, no-store" } });
  }
  const rawLoads = Array.isArray(body.loads) ? body.loads.slice(0, 200) : [];
  const loads = rawLoads.map(sanitizeExtensionLoad).filter((load): load is NonNullable<typeof load> => Boolean(load));
  const sources = Array.isArray(body.sources)
    ? body.sources.filter((item): item is ExtensionSource => item === "DAT One" || item === "Trucker Tools" || item === "TruckSmarter")
    : undefined;
  const stored = await replaceExtensionLoads(identity.sub, loads, sources);
  const merged = [...stored.dat.loads, ...stored.truckertools.loads, ...stored.trucksmarter.loads];
  return Response.json(
    {
      ok: true,
      accepted: loads.length,
      rejected: rawLoads.length - loads.length,
      loads: merged,
      status: await extensionLoadsPublic(identity.sub),
    },
    { headers: { "cache-control": "private, no-store" } },
  );
}

export async function GET(request: Request) {
  const identity = await requireIdentity(request);
  if (identity instanceof Response) return identity;
  const status = await extensionLoadsPublic(identity.sub);
  return Response.json({ status, loads: status.loads }, { headers: { "cache-control": "private, no-store" } });
}
