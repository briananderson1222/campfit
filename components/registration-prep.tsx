"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { CalendarClock, ChevronDown, ClipboardCheck, ExternalLink, RotateCcw } from "lucide-react";
import { safeExternalHref } from "@/lib/admin/safe-url";
import { useLang } from "@/lib/i18n/lang-context";
import { PREP_COPY, prepDay, prepSeasonLabel, type PrepLang } from "@/lib/registration-prep-copy";
import { nextPrepMarks, nextPrepStep, prepMarksKey, readPrepMarks, writePrepMarks, type PrepChecklist } from "@/lib/registration-prep";
import { useHydrated } from "@/lib/use-hydrated";
import { cn } from "@/lib/utils";

/**
 * A family's own check marks for one checklist, in this browser only. Marks
 * from an earlier revision are dropped and `cleared` says so. Marks from a
 * later revision (another tab already has newer steps) are left untouched:
 * this tab shows none, cannot write, and `newer` asks for a reload.
 */
function usePrepMarks(prep: PrepChecklist) {
  const key = prepMarksKey(prep.id);
  const [done, setDone] = useState<number[]>([]);
  const [cleared, setCleared] = useState(false);
  const [newer, setNewer] = useState(false);
  useEffect(() => {
    const load = () => {
      let raw: string | null = null;
      try { raw = window.localStorage.getItem(key); } catch { /* storage blocked: start empty */ }
      const marks = readPrepMarks(raw, prep.revision, prep.steps.length);
      setDone(marks.done);
      setNewer(marks.newer);
      if (marks.cleared) {
        setCleared(true);
        try { window.localStorage.setItem(key, writePrepMarks(prep.revision, [])); } catch { /* keep going */ }
      }
    };
    load();
    // Keep the camp page and Saved in step across tabs.
    const onStorage = (event: StorageEvent) => { if (event.key === key || event.key === null) load(); };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [key, prep.revision, prep.steps.length]);

  const toggle = useCallback((index: number, checked: boolean) => {
    let raw: string | null;
    try {
      raw = window.localStorage.getItem(key);
    } catch {
      // Storage blocked: the mark lasts for this visit.
      setDone((current) => [...new Set(checked ? [...current, index] : current.filter((i) => i !== index))].sort((a, b) => a - b));
      return;
    }
    // Read before writing, so another tab's newer steps or marks always win.
    const next = nextPrepMarks(raw, prep.revision, prep.steps.length, index, checked);
    if (next === null) {
      setNewer(true);
      setDone([]);
      return;
    }
    try { window.localStorage.setItem(key, next); } catch { /* the mark lasts for this visit */ }
    setDone(readPrepMarks(next, prep.revision, prep.steps.length).done);
  }, [key, prep.revision, prep.steps.length]);

  return { done, toggle, cleared, newer };
}

function usePrepCopy() {
  const { lang } = useLang();
  const l: PrepLang = lang === "es" ? "es" : "en";
  return { lang: l, copy: PREP_COPY[l] };
}

function NewerNote() {
  const { copy } = usePrepCopy();
  return (
    <p role="status" className="mb-2 flex items-start gap-2 rounded-xl bg-amber-300/15 px-3 py-2 text-sm text-amber-900 dark:text-amber-100">
      <RotateCcw className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <span>{copy.newer} <button type="button" onClick={() => window.location.reload()} className="font-semibold underline">{copy.reload}</button> {copy.reloadAfter}</span>
    </p>
  );
}

function Steps({ prep, done, toggle, campName, locked = false }: {
  prep: PrepChecklist; done: number[]; toggle: (index: number, checked: boolean) => void; campName: string; locked?: boolean;
}) {
  const id = useId();
  const hydrated = useHydrated();
  const { lang, copy } = usePrepCopy();
  return (
    <ol className="space-y-0.5" aria-label={copy.stepsFor(campName)}>
      {prep.steps.map((step, i) => {
        if (step.past) return null;
        const checked = done.includes(i);
        const link = safeExternalHref(step.url);
        return (
          <li key={i} className="rounded-xl px-2 hover:bg-pine-50/70 dark:hover:bg-pine-900/30">
            <label htmlFor={`${id}-${i}`} className="flex min-h-11 cursor-pointer items-start gap-3 py-2">
              <input
                id={`${id}-${i}`}
                type="checkbox"
                checked={checked}
                disabled={!hydrated || locked}
                onChange={(event) => toggle(i, event.target.checked)}
                className="mt-0.5 h-5 w-5 shrink-0 cursor-pointer accent-pine-600"
              />
              <span className={cn("min-w-0 text-sm leading-snug [overflow-wrap:anywhere]",
                checked ? "text-bark-400 line-through dark:text-cream-400" : "text-bark-700 dark:text-cream-100")}>
                {step.text}
                {checked && <span className="sr-only">{copy.doneMark}</span>}
              </span>
            </label>
            {(step.due || link) && (
              <div className="-mt-1 ml-8 flex flex-wrap items-center gap-x-4 text-xs text-bark-500 dark:text-cream-300">
                {step.due && (
                  <span className="inline-flex min-h-8 items-center gap-1.5">
                    <CalendarClock className="h-3.5 w-3.5 text-amber-600 dark:text-amber-300" aria-hidden />
                    {copy.by} <time dateTime={step.due}>{prepDay(step.due, lang)}</time>
                  </span>
                )}
                {link && (
                  <a
                    href={link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-11 items-center gap-1 font-semibold text-pine-700 underline-offset-2 hover:underline dark:text-pine-200 sm:min-h-8"
                  >
                    {copy.provider}
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                    <span className="sr-only">{copy.forStep(i + 1)}</span>
                  </a>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** Who checked the steps and when, in one line; the privacy and trust note one tap away. */
function Provenance({ prep }: { prep: PrepChecklist }) {
  const { lang, copy } = usePrepCopy();
  const source = safeExternalHref(prep.sourceUrl);
  const past = prep.steps.filter((step) => step.past).length;
  return (
    <div className="mt-2 space-y-1 border-t border-pine-200/50 pt-2 text-xs text-bark-500 dark:border-pine-700/50 dark:text-cream-300">
      {past > 0 && <p>{copy.past(past)}</p>}
      <p className="flex flex-wrap items-center gap-x-1">
        <span>{copy.checked} <time dateTime={prep.reviewedOn}>{prepDay(prep.reviewedOn, lang)}</time></span>
        {prep.revision > 1 && <span>· {copy.updated} <time dateTime={prep.revisedAt}>{prepDay(prep.revisedAt, lang)}</time></span>}
        {source && <>· <a href={source} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-8 items-center underline">{copy.source}<span className="sr-only">{copy.newTab}</span> ↗</a></>}
      </p>
      <details className="group">
        <summary className="inline-flex min-h-8 cursor-pointer items-center gap-1 font-semibold">
          <ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" aria-hidden />{copy.about}
        </summary>
        <p className="mt-1">{copy.privacy}</p>
      </details>
    </div>
  );
}

function ClearedNote({ prep }: { prep: PrepChecklist }) {
  const { lang, copy } = usePrepCopy();
  return (
    <p role="status" className="mb-2 flex items-start gap-2 rounded-xl bg-amber-300/15 px-3 py-2 text-sm text-amber-900 dark:text-amber-100">
      <RotateCcw className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <span>{copy.changed} <time dateTime={prep.revisedAt}>{prepDay(prep.revisedAt, lang)}</time>. {copy.cleared}</span>
    </p>
  );
}

function SeasonChips({ prep }: { prep: PrepChecklist }) {
  const { lang, copy } = usePrepCopy();
  return (
    <>
      <span className="badge bg-pine-50 text-pine-700 dark:bg-pine-900/40 dark:text-pine-200">{prepSeasonLabel(prep.seasonLabel, lang)}</span>
      {prep.preview && (
        <span className="badge bg-bark-700 text-cream-100" title={copy.previewTitle}>{copy.preview}</span>
      )}
    </>
  );
}

/** The checklist on a camp page, beside the listed opening date. */
export function RegistrationPrep({ prep, campName, opening }: { prep: PrepChecklist; campName: string; opening?: string | null }) {
  const { done, toggle, cleared, newer } = usePrepMarks(prep);
  const { copy } = usePrepCopy();
  const heading = useId();
  const active = prep.steps.filter((step) => !step.past).length;
  const count = done.filter((i) => !prep.steps[i]?.past).length;
  return (
    <section className="glass-panel p-5 sm:p-6" aria-labelledby={heading} id="registration-prep">
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <h2 id={heading} className="flex items-center gap-2 font-display text-lg font-bold text-bark-700 dark:text-cream-100">
          <ClipboardCheck className="h-5 w-5 text-pine-500" aria-hidden />
          {copy.heading}
        </h2>
        <SeasonChips prep={prep} />
        <span className="ml-auto text-sm font-semibold text-pine-700 dark:text-pine-200" aria-live="polite">{copy.done(count, active)}</span>
      </div>
      {opening && <p className="mb-1 text-sm text-bark-500 dark:text-cream-300">{copy.opens(opening)}</p>}
      {newer ? <NewerNote /> : cleared && <ClearedNote prep={prep} />}
      <Steps prep={prep} done={done} toggle={toggle} campName={campName} locked={newer} />
      <Provenance prep={prep} />
    </section>
  );
}

/** The same checklist folded into a saved camp, led by the next step. */
export function SavedRegistrationPrep({ prep, campName }: { prep: PrepChecklist; campName: string }) {
  const { done, toggle, cleared, newer } = usePrepMarks(prep);
  const active = prep.steps.filter((step) => !step.past).length;
  const count = done.filter((i) => !prep.steps[i]?.past).length;
  const next = nextPrepStep(prep, done);
  const { lang, copy } = usePrepCopy();
  return (
    <details className="group mt-3 rounded-2xl border border-pine-200/70 bg-pine-50/40 px-3 dark:border-pine-700/50 dark:bg-pine-900/20">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 py-2 text-sm [&::-webkit-details-marker]:hidden">
        <ClipboardCheck className="h-4 w-4 shrink-0 text-pine-600 dark:text-pine-300" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="font-semibold text-bark-700 dark:text-cream-100">{copy.heading}</span>
          {/* Names the camp for screen readers, so each saved camp's checklist is distinct. */}
          <span className="sr-only">{copy.forCamp(campName)}</span>
          <span className="text-bark-500 dark:text-cream-300"> · {count === active ? copy.allDone : copy.done(count, active)}</span>
          {next && (
            <span className="block truncate text-xs text-bark-500 dark:text-cream-300">
              {copy.next} {next.step.text}
              {next.step.due && <> · {copy.by.toLowerCase()} {prepDay(next.step.due, lang, false)}</>}
            </span>
          )}
        </span>
        {prep.preview && <span className="badge bg-bark-700 text-cream-100">{copy.previewShort}</span>}
        <ChevronDown className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="pb-3">
        <p className="mb-2 text-xs text-bark-500 dark:text-cream-300">{prepSeasonLabel(prep.seasonLabel, lang)}</p>
        {newer ? <NewerNote /> : cleared && <ClearedNote prep={prep} />}
        <Steps prep={prep} done={done} toggle={toggle} campName={campName} locked={newer} />
        <Provenance prep={prep} />
      </div>
    </details>
  );
}
