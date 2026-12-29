import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { pushConfigured, sendPush, type Target } from "@/lib/pushServer";

export const runtime = "nodejs";

/** Sends a test notification to the signed-in person's own phones. */
export async function POST(req: Request) {
  if (!pushConfigured()) return NextResponse.json({ error: "Notifications aren’t set up on the server yet." }, { status: 503 });
  const token = /^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "")?.[1];
  if (!token) return NextResponse.json({ error: "Please log in again." }, { status: 401 });
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: user, error: userError } = await sb.auth.getUser(token);
  if (userError || !user.user) return NextResponse.json({ error: "Please log in again." }, { status: 401 });
  // Row-level security limits this to the person's own phones.
  const { data: subs, error } = await sb.from("push_subscriptions").select("endpoint, p256dh, auth");
  if (error) return NextResponse.json({ error: "Couldn’t load your phones." }, { status: 500 });
  if (!subs?.length) return NextResponse.json({ error: "Turn on notifications on this phone first." }, { status: 400 });
  let sent = 0;
  for (const s of subs as Target[]) {
    const r = await sendPush(s, { title: "JobTrack test", body: "Notifications work. You’ll get the weekly email reminder Saturday at 8 AM.", url: "/email", tag: "test" });
    if (r === "ok") sent++;
    if (r === "gone") await sb.from("push_subscriptions").delete().eq("endpoint", s.endpoint);
  }
  if (!sent) return NextResponse.json({ error: "Couldn’t reach this phone. Turn notifications off and on again." }, { status: 502 });
  return NextResponse.json({ sent });
}
