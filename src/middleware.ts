import { NextResponse } from "next/server";
import { requireIdentity } from "../cursor/identity";

export async function middleware(request: Request) {
  const identity = await requireIdentity(request);
  if (identity instanceof Response) return identity;
  const response = NextResponse.next();
  response.headers.set("cache-control", "private, no-store");
  return response;
}

export const config = {
  matcher: "/api/:path*",
};
