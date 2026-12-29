import { extensionLoadsPublic, replaceExtensionLoads, sanitizeExtensionLoad, setExtensionActive } from "@/lib/extension-loads";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as {
    loads?: unknown;
    sources?: unknown;
    extensionActive?: unknown;
    clear?: unknown;
  };
  if (body.extensionActive === false || body.clear === true) {
    setExtensionActive(false);
    return Response.json({ ok: true, status: extensionLoadsPublic() }, { headers: { "cache-control": "private, no-store" } });
  }
  const rawLoads = Array.isArray(body.loads) ? body.loads.slice(0, 200) : [];
  const loads = rawLoads.map(sanitizeExtensionLoad).filter((load): load is NonNullable<typeof load> => Boolean(load));
  const sources = Array.isArray(body.sources)
    ? body.sources.filter((item): item is "DAT One" | "Trucker Tools" => item === "DAT One" || item === "Trucker Tools")
    : undefined;
  replaceExtensionLoads(loads, sources);
  return Response.json(
    { ok: true, accepted: loads.length, status: extensionLoadsPublic() },
    { headers: { "cache-control": "private, no-store" } },
  );
}

export async function GET() {
  return Response.json({ status: extensionLoadsPublic() }, { headers: { "cache-control": "private, no-store" } });
}
