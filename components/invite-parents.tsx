"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { Check, Copy, Mail, Share2, UserPlus, X } from "lucide-react";
import { invitePath } from "@/lib/invite-links";
import { useHydrated } from "@/lib/use-hydrated";
import { useLang } from "@/lib/i18n/lang-context";
import { growth } from "./growth";
import { inviteCopy } from "./invite-copy";

type Choice = { name: string; slug: string };

export function InviteParents({ camps, fromSaved = false, shortOnPhone = false, maxed = false }: {
  camps: Choice[]; fromSaved?: boolean; shortOnPhone?: boolean;
  /** The inviter already has the most free saves a referral unlocks. */
  maxed?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const ready = useHydrated();
  const copy = inviteCopy(useLang().lang);
  const [chosen, setChosen] = useState<string[]>([]);
  const [link, setLink] = useState<{ origin: string; code: string | null }>();
  const [status, setStatus] = useState<{ text: string; ok: boolean } | null>(null);
  const [failed, setFailed] = useState(false);

  async function load() {
    setLink(undefined);
    setFailed(false);
    try {
      const response = await fetch("/api/invites", { method: "POST" });
      if (!response.ok) throw new Error();
      const { code } = await response.json();
      if (fromSaved && !code) throw new Error();
      setLink({ origin: window.location.origin, code });
    } catch {
      setFailed(true);
      growth("invite_error");
    }
  }

  function open() {
    setChosen(fromSaved ? [] : camps.map(camp => camp.slug));
    setStatus(null);
    dialog.current?.showModal();
    growth("invite_open");
    void load();
  }

  const url = link ? link.origin + invitePath(link.code, chosen) : "";
  const message = chosen.length ? copy.askCamps : copy.askPlan;
  const text = link?.code ? message + copy.askReward : message;

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url);
      setStatus({ text: copy.copied, ok: true });
      growth("invite_copy");
    } catch {
      setStatus({ text: copy.copyFallback, ok: false });
    }
  }

  async function share() {
    setStatus(null);
    try {
      await navigator.share({ title: copy.shareTitle, text, url });
      setStatus({ text: copy.shared, ok: true });
      growth("invite_share");
    } catch (error) {
      if (!(error instanceof Error && error.name === "AbortError")) {
        setStatus({ text: copy.shareFailed, ok: false });
      }
    }
  }

  return (
    <>
      <button type="button" disabled={!ready} onClick={open} className="btn-secondary min-h-11">
        <UserPlus className="size-4" /> <span>{copy.invite}<span className={shortOnPhone ? "max-sm:sr-only" : undefined}>{copy.aFriend}</span></span>
      </button>
      <dialog ref={dialog} aria-labelledby="invite-title"
        className="fixed m-auto max-h-[85dvh] w-[min(28rem,92vw)] rounded-3xl p-5 sm:p-6 bg-cream-50 text-bark-600 dark:bg-bark-700 dark:text-cream-100 shadow-xl backdrop:bg-black/45">
        <div className="flex items-center justify-between gap-3">
          <h2 id="invite-title" className="text-xl font-display font-bold">{copy.title}</h2>
          <button className="p-3" aria-label={copy.close} onClick={() => dialog.current?.close()}><X className="size-5" /></button>
        </div>
        {!link ? (
          <div className="my-4">
            <p role="status">{failed ? copy.failed : copy.preparing}</p>
            {failed && <button type="button" className="btn-secondary min-h-11 mt-3" onClick={() => void load()}>{copy.retry}</button>}
          </div>
        ) : (
          <>
            <p className="my-3 text-sm">{link.code
              ? (maxed ? copy.rewardMaxed : copy.rewardRule)
              : <>{copy.guest} <Link className="underline" href={"/auth/login?next=" + encodeURIComponent(window.location.pathname + window.location.search)}>{copy.signInFirst}</Link>{copy.guestTail}</>}</p>
            {camps.length > 0 && <fieldset className="mb-4">
              <legend className="text-sm font-semibold">{copy.include}</legend>
              <div className="max-h-[24dvh] overflow-y-auto">
                {camps.map(({ slug, name }) => (
                  <label key={slug} className="flex gap-3 items-center py-2 min-h-11 text-sm [overflow-wrap:anywhere]">
                    <input type="checkbox" className="size-5 shrink-0 accent-pine-600" checked={chosen.includes(slug)}
                      disabled={chosen.length >= 3 && !chosen.includes(slug)}
                      onChange={event => {
                        setStatus(null);
                        setChosen(event.target.checked ? [...chosen, slug] : chosen.filter(value => value !== slug));
                      }} />
                    {name}
                  </label>
                ))}
              </div>
            </fieldset>}
            <p className="mb-4 text-sm">{copy.visibility}</p>
            <div className="flex flex-wrap gap-2">
              {typeof navigator.share === "function" && <button onClick={share} className="btn-primary min-h-11"><Share2 className="size-4" /> {copy.share}</button>}
              <button onClick={copyLink} className="btn-secondary min-h-11"><Copy className="size-4" /> {copy.copy}</button>
              <a className="btn-secondary min-h-11" onClick={() => growth("invite_email")}
                href={`mailto:?subject=${encodeURIComponent(copy.shareTitle)}&body=${encodeURIComponent(text + "\n\n" + url)}`}><Mail className="size-4" /> {copy.email}</a>
            </div>
            <p role="status" className={"text-sm mt-3 flex items-center gap-1.5 " + (status && !status.ok ? "text-red-700 dark:text-red-300" : "")}>
              {status?.ok && <Check aria-hidden className="size-4 text-pine-600 dark:text-pine-300" />}{status?.text}
            </p>
            <input aria-label={copy.link} className="input-field w-full mt-2" readOnly value={url} onFocus={event => event.target.select()} />
          </>
        )}
      </dialog>
    </>
  );
}
