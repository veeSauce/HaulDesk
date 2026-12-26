import { addDriver, listRoster, removeDriver, updateDriver, type DriverInput } from "@/lib/drivers";
import { logEvent } from "@/lib/ops";

export const dynamic = "force-dynamic";

function driverId(value: unknown): string {
  return String(value ?? "").trim().slice(0, 40);
}

export async function GET() {
  try {
    const drivers = await listRoster();
    return Response.json({ drivers }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Could not load drivers" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as DriverInput;
    const driver = await addDriver(body);
    await logEvent("fleet", `Added driver ${driver.name} (${driver.truckNumber}).`, "info", { driverId: driver.id });
    return Response.json({ driver });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Could not add driver" }, { status: 400 });
  }
}

export async function PATCH(request: Request) {
  try {
    const body = (await request.json()) as Partial<DriverInput> & { id?: string };
    const id = driverId(body.id);
    if (!id) return Response.json({ error: "Driver id is required" }, { status: 400 });
    const driver = await updateDriver(id, body);
    await logEvent("fleet", `Updated driver ${driver.name}.`, "info", { driverId: driver.id, dutyStatus: driver.dutyStatus });
    return Response.json({ driver });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Could not update driver" }, { status: 400 });
  }
}

export async function DELETE(request: Request) {
  try {
    const body = (await request.json()) as { id?: string };
    const id = driverId(body.id);
    if (!id) return Response.json({ error: "Driver id is required" }, { status: 400 });
    await removeDriver(id);
    await logEvent("fleet", `Removed driver ${id}.`, "warning", { driverId: id });
    return Response.json({ ok: true });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Could not remove driver" }, { status: 400 });
  }
}
