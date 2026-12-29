// The weekly email: which week, what's in it, and the plain-text email.
// A week runs Saturday through Friday in the company's time zone, and the
// draft is "ready" at 8 AM on the Saturday after it ends.
import type { AppData, EmailSettings, Job, Receipt, WeeklyReport } from "./types";
import { DEFAULT_EMAIL_SETTINGS } from "./types";
import { hourCost } from "./calc";
import { money, round2 } from "./format";

export const READY_HOUR = 8;

export const TIME_ZONES: { id: string; label: string }[] = [
  { id: "America/Denver", label: "Mountain (Idaho, Utah, Colorado)" },
  { id: "America/Boise", label: "Mountain – Boise" },
  { id: "America/Phoenix", label: "Arizona (no daylight saving)" },
  { id: "America/Los_Angeles", label: "Pacific" },
  { id: "America/Chicago", label: "Central" },
  { id: "America/New_York", label: "Eastern" },
  { id: "America/Anchorage", label: "Alaska" },
  { id: "Pacific/Honolulu", label: "Hawaii" },
];

/** The date (YYYY-MM-DD) and hour it is right now in a time zone. */
export function nowIn(timeZone: string, now: Date = new Date()): { date: string; hour: number } {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(now);
  } catch {
    parts = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(now);
  }
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")) % 24 };
}

/** Adds days to a YYYY-MM-DD date. */
export function addDays(date: string, n: number): string {
  const d = new Date(date + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const dow = (date: string) => new Date(date + "T12:00:00Z").getUTCDay(); // 0 = Sunday

/** The Saturday that starts the most recent week that has fully ended (Sat–Fri). */
export function lastFullWeekStart(today: string): string {
  let back = (dow(today) - 5 + 7) % 7; // days back to Friday
  if (back === 0) back = 7; // on a Friday, this week isn't over yet
  return addDays(today, -back - 6);
}

/** The Saturday that starts the week containing `date`. */
export function weekStartOf(date: string): string {
  return addDays(date, -((dow(date) + 1) % 7));
}

/** "Dec 19–25", or "Dec 27 – Jan 2" across months. */
export function weekLabel(start: string): string {
  const end = addDays(start, 6);
  const f = (d: string, opts: Intl.DateTimeFormatOptions) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", ...opts });
  return start.slice(5, 7) === end.slice(5, 7)
    ? `${f(start, { month: "short", day: "numeric" })}–${f(end, { day: "numeric" })}`
    : `${f(start, { month: "short", day: "numeric" })} – ${f(end, { month: "short", day: "numeric" })}`;
}

const dayLabel = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });

export interface ReportJob {
  job: Job;
  hours: { worker: string; hours: number; rate: number; cost: number }[];
  totalHours: number;
  labor: number;
  receipts: Receipt[];
}

export interface WeekReport {
  start: string;
  end: string;
  label: string;
  jobs: ReportJob[];
  totalHours: number;
  totalLabor: number;
  /** Receipts with a photo, in the order they appear in the email (by job, then date). */
  photos: Receipt[];
  receiptCount: number;
}

/** Hours and job receipts (not truck) from Saturday `start` through the Friday after. */
export function buildWeek(data: AppData, start: string): WeekReport {
  const end = addDays(start, 6);
  const inWeek = (d: string) => d >= start && d <= end;
  const workerName = (id: string) => data.workers.find((w) => w.id === id)?.name ?? "Removed worker";
  const jobs: ReportJob[] = [];
  for (const job of data.jobs) {
    const hrs = data.hours.filter((h) => h.jobId === job.id && inWeek(h.date));
    const receipts = data.receipts
      .filter((r) => r.jobId === job.id && inWeek(r.date))
      .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
    if (!hrs.length && !receipts.length) continue;
    // One line per worker (and per rate, if their rate changed mid-week).
    const lines = new Map<string, { worker: string; hours: number; rate: number; cost: number }>();
    for (const h of hrs) {
      const key = `${h.workerId}|${h.rate}`;
      const line = lines.get(key) ?? { worker: workerName(h.workerId), hours: 0, rate: h.rate, cost: 0 };
      line.hours = round2(line.hours + h.hours);
      line.cost = round2(line.cost + hourCost(h));
      lines.set(key, line);
    }
    const hours = [...lines.values()].sort((a, b) => b.hours - a.hours);
    jobs.push({
      job,
      hours,
      totalHours: round2(hours.reduce((s, l) => s + l.hours, 0)),
      labor: round2(hours.reduce((s, l) => s + l.cost, 0)),
      receipts,
    });
  }
  jobs.sort((a, b) => b.totalHours - a.totalHours || a.job.name.localeCompare(b.job.name));
  return {
    start,
    end,
    label: weekLabel(start),
    jobs,
    totalHours: round2(jobs.reduce((s, j) => s + j.totalHours, 0)),
    totalLabor: round2(jobs.reduce((s, j) => s + j.labor, 0)),
    photos: jobs.flatMap((j) => j.receipts.filter((r) => r.image)),
    receiptCount: jobs.reduce((s, j) => s + j.receipts.length, 0),
  };
}

const hrs = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(2).replace(/0$/, "")} hr${n === 1 ? "" : "s"}`;

/** The hours-and-receipts part of the email, as plain text. */
export function reportText(w: WeekReport): string {
  if (!w.jobs.length) return "No hours or receipts were logged this week.";
  const blocks = w.jobs.map((j) => {
    const lines = [j.job.name.toUpperCase()];
    const where = [j.job.customer, j.job.address].filter(Boolean).join(" · ");
    if (where) lines.push(where);
    if (j.hours.length) {
      lines.push("Hours:");
      for (const h of j.hours) lines.push(`  ${h.worker}: ${hrs(h.hours)} × ${money(h.rate)} = ${money(h.cost)}`);
      lines.push(`  Total: ${hrs(j.totalHours)}, ${money(j.labor)} labor`);
    } else {
      lines.push("Hours: none");
    }
    if (j.receipts.length) {
      lines.push(`Receipts (${j.receipts.length}):`);
      for (const r of j.receipts) lines.push(`  ${dayLabel(r.date)} – ${r.vendor}${r.kind === "return" ? " (return)" : ""}`);
    } else {
      lines.push("Receipts: none");
    }
    return lines.join("\n");
  });
  blocks.push(`WEEK TOTAL: ${hrs(w.totalHours)}, ${money(w.totalLabor)} labor, ${w.receiptCount} receipt${w.receiptCount === 1 ? "" : "s"}`);
  return blocks.join("\n\n");
}

export function emailSettingsOf(data: AppData): EmailSettings {
  return { ...DEFAULT_EMAIL_SETTINGS, ...(data.email?.settings ?? {}) };
}

export function savedReport(data: AppData, start: string): WeeklyReport | undefined {
  return data.email?.reports.find((r) => r.weekStart === start);
}

export function defaultSubject(data: AppData, w: WeekReport): string {
  return `${data.settings.companyName} hours & receipts, ${w.label}`;
}

/** The full email text from the template, with the numbers filled in. */
export function defaultBody(template: string, w: WeekReport, name: string): string {
  const t = template.includes("{report}") ? template : `${template.trimEnd()}\n\n{report}`;
  return t.replaceAll("{week}", w.label).replaceAll("{name}", name).replaceAll("{report}", reportText(w));
}

/** True once it's 8 AM Saturday (company time) after the week ends. */
export function isReady(start: string, timeZone: string, now: Date = new Date()): boolean {
  const { date, hour } = nowIn(timeZone, now);
  const readyDay = addDays(start, 7);
  return date > readyDay || (date === readyDay && hour >= READY_HOUR);
}

/** The week the Email tab opens on, and whether its draft is waiting to be sent. */
export function currentDraft(data: AppData, now: Date = new Date()): { start: string; waiting: boolean } {
  const tz = emailSettingsOf(data).timeZone;
  const start = lastFullWeekStart(nowIn(tz, now).date);
  const sent = !!savedReport(data, start)?.sentAt;
  // Nothing logged that week: nothing to send, so no reminder.
  const empty = buildWeek(data, start).jobs.length === 0;
  return { start, waiting: !sent && !empty && isReady(start, tz, now) };
}

/** A mailto: link that opens the phone's email app (Gmail on most Android phones) ready to send. */
export function mailtoLink(to: string, subject: string, body: string): string {
  const recipients = to
    .split(/[,;\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map(encodeURIComponent)
    .join(",");
  // Phones want CRLF line breaks in mailto bodies.
  return `mailto:${recipients}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body.replace(/\r?\n/g, "\r\n"))}`;
}
