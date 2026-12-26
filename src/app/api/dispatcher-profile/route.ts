import { readDispatcherProfile, saveDispatcherProfile } from "@/lib/profile";
import type { DispatcherProfile } from "@/lib/pick-email";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const profile = await readDispatcherProfile();
    return Response.json({ profile }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Could not load profile" }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  try {
    const body = (await request.json()) as Partial<DispatcherProfile>;
    const profile = await saveDispatcherProfile(body);
    return Response.json({ profile }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Could not save profile" }, { status: 400 });
  }
}
