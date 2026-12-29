"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAppData } from "@/lib/useAppData";
import { currentDraft } from "@/lib/weekly";
import { BriefcaseIcon, ClockIcon, MailIcon, ReceiptIcon, SettingsIcon } from "./icons";

const tabs = [
  { href: "/", label: "Jobs", Icon: BriefcaseIcon, match: (p: string) => p === "/" || p.startsWith("/jobs") },
  { href: "/receipt", label: "Receipt", Icon: ReceiptIcon, match: (p: string) => p.startsWith("/receipt"), ownerOnly: true },
  { href: "/hours", label: "Hours", Icon: ClockIcon, match: (p: string) => p.startsWith("/hours") },
  { href: "/email", label: "Email", Icon: MailIcon, match: (p: string) => p.startsWith("/email"), ownerOnly: true },
  { href: "/settings", label: "Settings", Icon: SettingsIcon, match: (p: string) => p.startsWith("/settings") },
];

export function TabBar() {
  const path = usePathname();
  const data = useAppData();
  const isWorker = data?.role === "worker";
  // Dot on the Email tab from Saturday 8 AM until that week's email is opened to send.
  const emailWaiting = !!data && !isWorker && currentDraft(data).waiting;
  return (
    <nav className="z-40 shrink-0 border-t border-line bg-white pb-[env(safe-area-inset-bottom)]">
      <ul className="mx-auto flex max-w-lg">
        {tabs.filter((t) => !(isWorker && "ownerOnly" in t)).map(({ href, label, Icon, match }) => {
          const active = match(path);
          return (
            <li key={href} className="flex-1">
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={`flex h-16 flex-col items-center justify-center gap-1 text-xs font-semibold ${active ? "text-brand" : "text-slate-500"}`}
              >
                <span className={`relative flex h-8 w-14 items-center justify-center rounded-full ${active ? "bg-brand/10" : ""}`}>
                  <Icon size={22} strokeWidth={active ? 2.25 : 2} />
                  {href === "/email" && emailWaiting && (
                    <span data-testid="email-dot" aria-label="Weekly email ready" className="absolute top-0.5 right-3 h-2.5 w-2.5 rounded-full bg-loss ring-2 ring-white" />
                  )}
                </span>
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
