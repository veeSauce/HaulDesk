import { AsyncLocalStorage } from "node:async_hooks";
import { requireIdentity } from "../../cursor/identity";

const viewers = new AsyncLocalStorage<string>();

export function currentViewer() {
  const owner = viewers.getStore()?.trim() ?? "";
  if (!owner) throw new Error("A signed-in viewer is required for this board session.");
  return owner;
}

export function runAsViewer<T>(owner: string, work: () => Promise<T>): Promise<T> {
  const id = owner.trim();
  if (!id) return Promise.reject(new Error("A signed-in viewer is required."));
  return viewers.run(id, work);
}

export async function withViewer(request: Request, work: (owner: string) => Promise<Response>): Promise<Response> {
  const identity = await requireIdentity(request);
  if (identity instanceof Response) return identity;
  return runAsViewer(identity.sub, () => work(identity.sub));
}
