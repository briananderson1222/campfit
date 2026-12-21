import { isParentRequest } from "@/lib/parent-request";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { setPlannedSession, setRegistrationEmail, deleteSavedCamp, getSavedCampIds, updateParent } from "@/lib/save-repository";

// GET /api/saves — list the current user's saved camp IDs
export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ savedIds: [] });
  }

  const savedIds = await getSavedCampIds(user.id);

  return NextResponse.json({
    savedIds,
  });
}

// POST /api/saves — save a camp
export async function POST(request: Request) {
  if (!isParentRequest(request)) return NextResponse.json({ error: "Use CampFit to make this change." }, { status: 403 });
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const campId = (await request.json().catch(() => null))?.campId;
  if (typeof campId !== "string" || !campId) {
    return NextResponse.json({ error: "campId required" }, { status: 400 });
  }

  const { status, body } = await updateParent(user, campId);
  return NextResponse.json(body, { status });
}

// DELETE /api/saves?campId=xxx — remove a saved camp
export async function DELETE(request: Request) {
  if (!isParentRequest(request)) return NextResponse.json({ error: "Use CampFit to make this change." }, { status: 403 });
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const campId = searchParams.get("campId");
  if (!campId) {
    return NextResponse.json({ error: "campId required" }, { status: 400 });
  }

  await deleteSavedCamp(user.id, campId);

  return NextResponse.json({ success: true });
}

export async function PATCH(request: Request) {
  if (!isParentRequest(request)) return NextResponse.json({ error: "Use CampFit to make this change." }, { status: 403 });
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  const data = await request.json().catch(() => null);
  if (typeof data?.session === "string" && typeof data.selected === "boolean") {
    const saved = await setPlannedSession(user.id, data.session, data.selected);
    if (saved === "assigned") return NextResponse.json({ success: false, error: "A camper in your household plan attends this session. Unassign it there first." }, { status: 409 });
    return NextResponse.json({ success: saved }, { status: saved ? 200 : 404 });
  }
  if (typeof data?.campId !== "string" || typeof data.notifyEmail !== "boolean") {
    return NextResponse.json({ error: "Choose a saved camp and email preference." }, { status: 400 });
  }
  if (!await setRegistrationEmail(user.id, data.campId, data.notifyEmail)) {
    return NextResponse.json({ error: "Saved camp unavailable" }, { status: 404 });
  }
  return NextResponse.json({ success: true });
}
