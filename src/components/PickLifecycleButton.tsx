"use client";

import type { PickedLoad } from "@/lib/pick-email";

export function PickLifecycleButton({
  pick,
  onPick,
  onReview,
}: {
  pick?: PickedLoad;
  onPick: () => void;
  onReview: () => void;
}) {
  if (!pick) {
    return <button type="button" className="pick-action" onClick={onPick}>Pick</button>;
  }
  if (pick.lifecycle === "confirmed") {
    return <button type="button" className="pick-state confirmed" onClick={onReview}>Confirmed</button>;
  }
  return <button type="button" className="pick-state awaiting" onClick={onReview}>Sent · Awaiting Reply</button>;
}
