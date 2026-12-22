import { NextResponse, type NextRequest } from "next/server";
import { refreshSession } from "@/lib/auth/proxy";

export async function proxy(request: NextRequest) {
  // Keeps the user logged in.
  const { account, response } = await refreshSession(request);

  const isAdminRoute =
    request.nextUrl.pathname.startsWith("/admin") ||
    request.nextUrl.pathname.startsWith("/api/admin");

  if (isAdminRoute) {
    if (!account?.email) {
      if (request.nextUrl.pathname.startsWith('/api/admin')) {
        return NextResponse.json({ error: 'Sign in again to continue.' }, { status: 401 });
      }
      const loginUrl = new URL("/auth/login", request.url);
      loginUrl.searchParams.set(
        "next",
        `${request.nextUrl.pathname}${request.nextUrl.search}`
      );
      return NextResponse.redirect(loginUrl);
    }
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|provider-icon/|favicon.ico|manifest.json|sw\\.js$|icons/.*|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
