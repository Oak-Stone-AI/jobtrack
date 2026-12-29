import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { pushConfigured, sendPush, type Target } from "@/lib/pushServer";
import { weekLabel } from "@/lib/weekly";

export const runtime = "nodejs";
export const maxDuration = 60;

// Called every hour by the database scheduler (pg_cron). The database decides
// which companies have reached Saturday 8 AM in their own time zone.
export async function POST(req: Request) {
  const secret = process.env.CRON_SECRET ?? "";
  const given = req.headers.get("x-cron-secret") ?? "";
  const ok = secret.length > 0 && given.length === secret.length && timingSafeEqual(Buffer.from(given), Buffer.from(secret));
  if (!ok) return NextResponse.json({ error: "Not allowed" }, { status: 401 });
  if (!pushConfigured()) return NextResponse.json({ error: "Push not configured" }, { status: 503 });

  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await sb.rpc("cron_due_pushes", { p_secret: secret });
  if (error) {
    console.error("cron_due_pushes:", error.message);
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }
  const rows = (data ?? []) as (Target & { company_name: string; week_start: string; hours: number; receipts: number })[];
  let sent = 0, gone = 0, failed = 0;
  for (const r of rows) {
    const hrs = Number(r.hours);
    const result = await sendPush(r, {
      title: "Weekly email is ready",
      body: `${weekLabel(r.week_start)}: ${hrs} hr${hrs === 1 ? "" : "s"}, ${r.receipts} receipt${Number(r.receipts) === 1 ? "" : "s"}. Tap to check it and send.`,
      url: "/email",
      tag: `weekly-${r.week_start}`,
    });
    if (result === "ok") sent++;
    else if (result === "gone") {
      gone++;
      await sb.rpc("cron_drop_push", { p_secret: secret, p_endpoint: r.endpoint });
    } else failed++;
  }
  return NextResponse.json({ due: rows.length, sent, gone, failed });
}
