import { updateParent } from "@/lib/save-repository";
import { NextResponse } from "next/server";
import { authReturnPath } from "@/lib/auth-return-path";
import { signInWithCode } from "@/lib/auth/server";

// Keep the browser on the host that received the session cookies, even
// when Next's internal request origin differs from the public address.
function returnTo(path: string) {
  return new NextResponse(null, { status: 303, headers: { Location: path, "Cache-Control": "no-store" } });
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get("code");
  const next = authReturnPath(searchParams.get("next"));

  if (code) {
    const session = await signInWithCode(code);
    if (session) {
      const { account } = session;
      const invite = searchParams.get("invite") ?? account?.invite;
      if (invite && account) await updateParent(account, undefined, invite);
      return returnTo(next);
    }
  }

  return returnTo(`/auth/login?error=auth_callback_failed&next=${encodeURIComponent(next)}`);
}
