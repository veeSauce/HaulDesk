import { buildExtensionZip } from "@/lib/extension-zip";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    const zip = await buildExtensionZip();
    return new Response(new Uint8Array(zip), {
      headers: {
        "content-type": "application/zip",
        "content-disposition": 'attachment; filename="hauldesk-chrome-extension.zip"',
        "cache-control": "private, no-store",
      },
    });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Could not package the HaulDesk extension." },
      { status: 500, headers: { "cache-control": "private, no-store" } },
    );
  }
}
