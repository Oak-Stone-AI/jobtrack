// Server-only helpers for sending Web Push notifications.
import webpush from "web-push";

export function pushConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
}

let ready = false;
function setup() {
  if (ready) return;
  webpush.setVapidDetails("https://jobtrack-murex.vercel.app", process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!, process.env.VAPID_PRIVATE_KEY!);
  ready = true;
}

export interface Target {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** Sends one notification. Returns "gone" when the phone's subscription no longer exists. */
export async function sendPush(t: Target, payload: { title: string; body: string; url?: string; tag?: string }): Promise<"ok" | "gone" | "failed"> {
  setup();
  try {
    await webpush.sendNotification({ endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } }, JSON.stringify(payload), { TTL: 60 * 60 * 12, urgency: "normal" });
    return "ok";
  } catch (e) {
    const code = (e as { statusCode?: number }).statusCode;
    if (code === 404 || code === 410) return "gone";
    console.error("push failed", code, (e as Error).message);
    return "failed";
  }
}
