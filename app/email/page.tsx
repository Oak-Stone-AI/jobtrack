"use client";
import { useEffect, useState } from "react";
import { useAppData, useSession } from "@/lib/useAppData";
import { saveWeeklyReport, StoreError, updateEmailSettings } from "@/lib/store";
import { toast } from "@/lib/toast";
import { money } from "@/lib/format";
import type { AppData, EmailSettings } from "@/lib/types";
import {
  addDays,
  buildWeek,
  currentDraft,
  defaultBody,
  defaultSubject,
  emailSettingsOf,
  isReady,
  mailtoLink,
  nowIn,
  READY_HOUR,
  savedReport,
  TIME_ZONES,
  weekStartOf,
  type WeekReport,
} from "@/lib/weekly";
import { OwnersOnly } from "@/components/AppShell";
import { Button, Card, Field, inputClass, Loading, PageTitle, SectionLabel, Sheet } from "@/components/ui";
import { ChevronLeftIcon, ChevronRightIcon, MailIcon, SettingsIcon } from "@/components/icons";
import { disablePush, enablePush, pushStatus, sendTestPush, type PushStatus } from "@/lib/push";

function guard(fn: () => void): boolean {
  try {
    fn();
    return true;
  } catch (e) {
    toast(e instanceof StoreError ? e.message : "Couldn’t save. Try again.", "error");
    return false;
  }
}

const longDay = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });

export default function EmailPage() {
  const data = useAppData();
  const session = useSession();
  const [week, setWeek] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  if (!data) return <Loading />;
  if (data.role === "worker") return <OwnersOnly what="send the weekly email" />;

  const settings = emailSettingsOf(data);
  const start = week ?? currentDraft(data).start;
  const thisWeek = weekStartOf(nowIn(settings.timeZone).date);
  const w = buildWeek(data, start);
  const firstName = (session?.name ?? "").split(/\s+/)[0] || data.settings.companyName;

  return (
    <>
      <PageTitle
        sub={`${longDay(w.start)} – ${longDay(w.end)}`}
        right={
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            aria-label="Email settings"
            className="flex h-12 w-12 items-center justify-center rounded-full bg-white text-ink ring-1 ring-line active:bg-slate-50"
          >
            <SettingsIcon size={22} />
          </button>
        }
      >
        Weekly email
      </PageTitle>

      <div className="mb-3 flex items-center gap-2">
        <button
          type="button"
          onClick={() => setWeek(addDays(start, -7))}
          aria-label="Previous week"
          className="flex h-12 w-12 items-center justify-center rounded-xl bg-white ring-1 ring-line active:bg-slate-50"
        >
          <ChevronLeftIcon size={22} />
        </button>
        <div className="flex-1 text-center">
          <StatusPill data={data} start={start} thisWeek={thisWeek} />
        </div>
        <button
          type="button"
          onClick={() => setWeek(addDays(start, 7))}
          disabled={start >= thisWeek}
          aria-label="Next week"
          className="flex h-12 w-12 items-center justify-center rounded-xl bg-white ring-1 ring-line active:bg-slate-50 disabled:opacity-30"
        >
          <ChevronRightIcon size={22} />
        </button>
      </div>

      <ReminderCard />

      <Draft key={start} data={data} w={w} settings={settings} firstName={firstName} onOpenSettings={() => setSettingsOpen(true)} />

      <Sheet open={settingsOpen} title="Weekly email settings" onClose={() => setSettingsOpen(false)}>
        <SettingsForm
          initial={settings}
          onSave={(s) => {
            if (guard(() => updateEmailSettings(s))) {
              setSettingsOpen(false);
              toast("Email settings saved");
            }
          }}
        />
      </Sheet>
    </>
  );
}

function StatusPill({ data, start, thisWeek }: { data: AppData; start: string; thisWeek: string }) {
  const tz = emailSettingsOf(data).timeZone;
  const sentAt = savedReport(data, start)?.sentAt;
  let text: string, tone: string;
  if (sentAt) {
    const t = new Date(sentAt).toLocaleString("en-US", { timeZone: tz, weekday: "short", hour: "numeric", minute: "2-digit" });
    text = `✓ Opened in email ${t}`;
    tone = "bg-emerald-50 text-emerald-800 ring-emerald-200";
  } else if (start >= thisWeek) {
    text = "This week so far";
    tone = "bg-slate-100 text-slate-700 ring-slate-200";
  } else if (isReady(start, tz) && buildWeek(data, start).jobs.length === 0) {
    text = "Nothing logged this week";
    tone = "bg-slate-100 text-slate-700 ring-slate-200";
  } else if (isReady(start, tz)) {
    text = "● Ready to send";
    tone = "bg-amber-50 text-amber-900 ring-amber-200";
  } else {
    text = `Ready Saturday ${READY_HOUR} AM`;
    tone = "bg-slate-100 text-slate-700 ring-slate-200";
  }
  return <span data-testid="email-status" className={`inline-block rounded-full px-3 py-1.5 text-sm font-bold ring-1 ${tone}`}>{text}</span>;
}

function Draft({
  data,
  w,
  settings,
  firstName,
  onOpenSettings,
}: {
  data: AppData;
  w: WeekReport;
  settings: EmailSettings;
  firstName: string;
  onOpenSettings: () => void;
}) {
  const saved = savedReport(data, w.start);
  const fresh = defaultBody(settings.message, w, firstName);
  const [to, setTo] = useState(saved?.to ?? settings.to);
  const [subject, setSubject] = useState(saved?.subject ?? defaultSubject(data, w));
  const [body, setBody] = useState(saved?.body ?? fresh);
  const edited = saved?.body !== undefined && saved.body !== fresh;
  const [pdfBusy, setPdfBusy] = useState(false);
  const [canShareFiles, setCanShareFiles] = useState(false);

  // Until the owner edits the text, keep it in step with new hours and receipts.
  useEffect(() => {
    if (saved?.body === undefined) setBody(fresh);
  }, [fresh, saved?.body]);
  // A new default recipient applies to drafts that don't have their own.
  useEffect(() => {
    if (saved?.to === undefined) setTo(settings.to);
  }, [settings.to, saved?.to]);
  useEffect(() => {
    try {
      const probe = new File([new Uint8Array(1)], "x.pdf", { type: "application/pdf" });
      setCanShareFiles(!!navigator.canShare?.({ files: [probe] }));
    } catch {
      setCanShareFiles(false);
    }
  }, []);

  const save = (patch: Parameters<typeof saveWeeklyReport>[1]) => guard(() => saveWeeklyReport(w.start, patch));
  const pdfName = `receipts-${w.start}-to-${w.end}.pdf`;

  async function makePdf(): Promise<File | null> {
    setPdfBusy(true);
    try {
      const { receiptPhotosPdf } = await import("@/lib/receiptPdf");
      const blob = await receiptPhotosPdf(w.photos, data.jobs, subject);
      return new File([blob], pdfName, { type: "application/pdf" });
    } catch {
      toast("Couldn’t make the photo PDF. Try again.", "error");
      return null;
    } finally {
      setPdfBusy(false);
    }
  }

  async function downloadPdf() {
    const file = await makePdf();
    if (!file) return;
    const url = URL.createObjectURL(file);
    const a = document.createElement("a");
    a.href = url;
    a.download = pdfName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    toast("PDF saved to your Downloads");
  }

  async function shareWithPdf() {
    const file = await makePdf();
    if (!file) return;
    try {
      await navigator.share({ files: [file], title: subject, text: body });
      save({ to, subject, sentAt: new Date().toISOString() });
    } catch (e) {
      if ((e as { name?: string })?.name !== "AbortError") toast("Couldn’t open the share menu.", "error");
    }
  }

  const noRecipient = !to.trim();

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-3 gap-2">
        <Stat n={`${w.totalHours}`} s="hours" />
        <Stat n={money(w.totalLabor, { cents: false })} s="labor" />
        <Stat n={`${w.receiptCount}`} s={`receipt${w.receiptCount === 1 ? "" : "s"}`} />
      </div>

      {w.jobs.length > 0 && (
        <Card className="py-1">
          <ul className="divide-y divide-line">
            {w.jobs.map((j) => (
              <li key={j.job.id} className="flex items-center justify-between gap-3 py-2.5">
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{j.job.name}</span>
                  <span className="block truncate text-sm text-muted">
                    {j.job.customer || "No customer"} · {j.receipts.length} receipt{j.receipts.length === 1 ? "" : "s"}
                  </span>
                </span>
                <span className="shrink-0 font-bold tabular">{j.totalHours} hrs</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card className="flex flex-col gap-4">
        <Field label="To" hint={noRecipient ? <button type="button" className="font-semibold text-brand" onClick={onOpenSettings}>Set who always gets it →</button> : undefined}>
          {(id) => (
            <input
              id={id}
              type="email"
              multiple
              inputMode="email"
              autoComplete="email"
              className={inputClass}
              value={to}
              placeholder="receptionist@example.com"
              onChange={(e) => setTo(e.target.value)}
              onBlur={() => to !== (saved?.to ?? settings.to) && save({ to })}
            />
          )}
        </Field>
        <Field label="Subject">
          {(id) => (
            <input
              id={id}
              className={inputClass}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              onBlur={() => subject !== (saved?.subject ?? defaultSubject(data, w)) && save({ subject })}
            />
          )}
        </Field>
        <Field label="Email" hint={edited ? undefined : "Change anything you like. It updates by itself until you edit it."}>
          {(id) => (
            <textarea
              id={id}
              rows={16}
              className={`${inputClass} py-3 text-[15px] leading-snug`}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              onBlur={() => body !== (saved?.body ?? fresh) && save({ body })}
            />
          )}
        </Field>
        {edited && (
          <Button
            variant="secondary"
            onClick={() => {
              setBody(fresh);
              save({ body: undefined });
            }}
          >
            Undo my edits (use the latest numbers)
          </Button>
        )}
      </Card>

      <a
        href={noRecipient ? undefined : mailtoLink(to, subject, body)}
        onClick={(e) => {
          if (noRecipient) {
            e.preventDefault();
            toast("Add who it goes to first.", "error");
            return;
          }
          save({ to, subject, body: body === fresh ? undefined : body, sentAt: new Date().toISOString() });
        }}
        className="flex min-h-[56px] items-center justify-center gap-2 rounded-xl bg-brand text-[17px] font-bold text-on-brand shadow-sm shadow-brand/20 active:bg-brand-dark"
        data-testid="open-gmail"
      >
        <MailIcon size={20} /> Open in Gmail
      </a>

      <Card className="flex flex-col gap-3">
        <div>
          <div className="font-bold">Receipt photos ({w.photos.length})</div>
          <p className="text-sm text-muted">
            Gmail can’t be handed a file from a link, so save the PDF first. Then in Gmail tap the paperclip, choose Attach file, and pick it from Downloads.
          </p>
        </div>
        <Button variant="secondary" onClick={downloadPdf} disabled={pdfBusy || w.photos.length === 0}>
          {pdfBusy ? "Making PDF…" : "Download photos (PDF)"}
        </Button>
        {canShareFiles && w.photos.length > 0 && (
          <Button variant="ghost" onClick={shareWithPdf} disabled={pdfBusy}>
            Or share the email with the PDF attached
          </Button>
        )}
      </Card>

      {savedReport(data, w.start)?.sentAt && (
        <Button variant="ghost" onClick={() => save({ sentAt: null })}>
          Didn’t send it? Mark as not sent
        </Button>
      )}
    </div>
  );
}

function Stat({ n, s }: { n: string; s: string }) {
  return (
    <div className="rounded-2xl bg-white p-3 ring-1 ring-line">
      <div className="text-xl font-bold tabular">{n}</div>
      <div className="text-sm text-muted">{s}</div>
    </div>
  );
}

function SettingsForm({ initial, onSave }: { initial: EmailSettings; onSave: (s: EmailSettings) => void }) {
  const [to, setTo] = useState(initial.to);
  const [message, setMessage] = useState(initial.message);
  const [timeZone, setTimeZone] = useState(initial.timeZone);
  const zones = TIME_ZONES.some((z) => z.id === timeZone) ? TIME_ZONES : [{ id: timeZone, label: timeZone }, ...TIME_ZONES];
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ to: to.trim(), message: message.trim() || initial.message, timeZone });
      }}
    >
      <Field label="Always send to" hint="Separate more than one address with a comma.">
        {(id) => <input id={id} type="email" multiple inputMode="email" className={inputClass} value={to} onChange={(e) => setTo(e.target.value)} placeholder="receptionist@example.com" />}
      </Field>
      <Field label="Time zone" hint={`The week runs Saturday to Friday. The email is ready Saturday at ${READY_HOUR} AM.`}>
        {(id) => (
          <select id={id} className={inputClass} value={timeZone} onChange={(e) => setTimeZone(e.target.value)}>
            {zones.map((z) => (
              <option key={z.id} value={z.id}>
                {z.label}
              </option>
            ))}
          </select>
        )}
      </Field>
      <SectionLabel>Template</SectionLabel>
      <Field
        label="Email text"
        hint={
          <>
            <b>{"{week}"}</b> becomes the dates, <b>{"{report}"}</b> the hours and receipts by job, and <b>{"{name}"}</b> your first name.
          </>
        }
      >
        {(id) => <textarea id={id} rows={9} className={`${inputClass} py-3`} value={message} onChange={(e) => setMessage(e.target.value)} />}
      </Field>
      <Button type="submit">Save settings</Button>
    </form>
  );
}

function ReminderCard() {
  const [status, setStatus] = useState<PushStatus | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    pushStatus().then(setStatus, () => setStatus("unsupported"));
  }, []);
  if (!status || status === "unsupported") return null;

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast(e instanceof StoreError ? e.message : "That didn’t work. Try again.", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="mb-4 flex flex-col gap-3" data-testid="reminder-card">
      <div className="flex items-start gap-3">
        <span aria-hidden="true" className="text-2xl leading-none">🔔</span>
        <div className="min-w-0 flex-1">
          <div className="font-bold">
            {status === "on" ? "Saturday reminder is on" : status === "blocked" ? "Notifications are blocked" : "Get a reminder on this phone"}
          </div>
          <p className="text-sm text-muted">
            {status === "on" && `A notification Saturday at ${READY_HOUR} AM when the weekly email is ready.`}
            {status === "off" && `A notification Saturday at ${READY_HOUR} AM so you don’t forget to send it.`}
            {status === "blocked" && "Notifications are blocked for JobTrack. In Chrome, tap the icon left of the web address, then Permissions → Notifications → Allow. Then reload."}
            {status === "needs-install" && "On iPhone, first add JobTrack to your Home Screen: tap Share, then Add to Home Screen. Open it from there and turn this on."}
          </p>
        </div>
      </div>
      {status === "off" && (
        <Button
          disabled={busy}
          onClick={() =>
            run(async () => {
              const next = await enablePush();
              setStatus(next);
              if (next === "on") toast("Reminders on for this phone");
            })
          }
        >
          {busy ? "Turning on…" : "Turn on reminders"}
        </Button>
      )}
      {status === "on" && (
        <div className="grid grid-cols-2 gap-2">
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await sendTestPush();
                toast("Test sent. Check your notifications.");
              })
            }
          >
            Send a test
          </Button>
          <Button variant="ghost" disabled={busy} onClick={() => run(async () => setStatus(await disablePush()))}>
            Turn off
          </Button>
        </div>
      )}
    </Card>
  );
}
