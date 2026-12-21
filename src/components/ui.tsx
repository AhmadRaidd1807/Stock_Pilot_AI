import { ReactNode } from "react";
export const Card = ({ children, className = "" }: { children: ReactNode; className?: string }) =>
  <section className={`rounded-xl border border-line bg-white p-5 ${className}`}>{children}</section>;
export const CardTitle = ({ title, hint, right }: { title: string; hint?: string; right?: ReactNode }) =>
  <div className="mb-3 flex items-start justify-between gap-3"><div><h2 className="font-bold">{title}</h2>{hint && <p className="text-sm text-ink/55">{hint}</p>}</div>{right}</div>;
const TONES = { ok: "bg-teal/12 text-teal", warn: "bg-signal/30 text-ink", bad: "bg-alert/12 text-alert", mute: "bg-ink/10 text-ink/60" };
export const Badge = ({ tone, children }: { tone: keyof typeof TONES; children: ReactNode }) =>
  <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONES[tone]}`}>{children}</span>;
