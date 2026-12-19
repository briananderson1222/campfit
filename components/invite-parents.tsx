"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { Copy, Mail, Share2, UserPlus, X } from "lucide-react";
import { invitePath } from "@/lib/invite-links";
import { useHydrated } from "@/lib/use-hydrated";

type Choice = { name: string; slug: string };

export function InviteParents({ camps, fromSaved = false, shortOnPhone = false }: { camps: Choice[]; fromSaved?: boolean; shortOnPhone?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const ready = useHydrated();
  const [chosen, setChosen] = useState<string[]>([]);
  const [link, setLink] = useState<{ origin: string; code: string | null }>();
  const [status, setStatus] = useState("");
  const [failed, setFailed] = useState(false);

  async function open() {
    setChosen(fromSaved ? [] : camps.map(camp => camp.slug));
    setLink(undefined);
    setStatus("");
    setFailed(false);
    dialog.current?.showModal();
    try {
      const response = await fetch("/api/invites", { method: "POST" });
      if (!response.ok) throw new Error();
      const { code } = await response.json();
      if (fromSaved && !code) throw new Error();
      setLink({ origin: window.location.origin, code });
    } catch {
      setFailed(true);
    }
  }

  const url = link ? link.origin + invitePath(link.code, chosen) : "";
  const message = chosen.length ? "Want to look at these camps together?" : "Want to plan summer camps together on CampFit?";
  const text = link?.code ? message + " Join for free, verify your email and save a camp so we both get 10 saves." : message;

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setStatus("Invite link copied.");
    } catch {
      setStatus("Select the link below to copy it.");
    }
  }

  async function share() {
    setStatus("");
    try {
      await navigator.share({ title: "Join me on CampFit", text, url });
    } catch (error) {
      if (!(error instanceof Error && error.name === "AbortError")) {
        setStatus("Sharing is unavailable. Copy the link instead.");
      }
    }
  }

  return (
    <>
      <button type="button" disabled={!ready} onClick={open} className="btn-secondary min-h-11">
        <UserPlus className="size-4" /> Invite<span className={shortOnPhone ? "max-sm:sr-only" : undefined}> a friend</span>
      </button>
      <dialog ref={dialog} aria-labelledby="invite-title"
        className="fixed m-auto max-h-[85dvh] w-[min(28rem,92vw)] rounded-3xl p-5 sm:p-6 bg-cream-50 text-bark-600 dark:bg-bark-700 dark:text-cream-100 shadow-xl backdrop:bg-black/45">
        <div className="flex items-center justify-between gap-3">
          <h2 id="invite-title" className="text-xl font-display font-bold">Invite a friend</h2>
          <button className="p-3" aria-label="Close invitation" onClick={() => dialog.current?.close()}><X className="size-5" /></button>
        </div>
        {!link ? <p role="status" className="my-4">{failed ? "Could not make a link. Refresh and try again." : "Preparing your link…"}</p> : (
          <>
            <p className="my-3 text-sm">{link.code
              ? "When a new parent joins through this link, verifies their email and saves a camp, you each get 10 total free saves."
              : <>Anyone can join for free. <Link className="underline" href={"/auth/login?next=" + encodeURIComponent(window.location.pathname + window.location.search)}>Sign in first</Link> to earn extra saves.</>}</p>
            {camps.length > 0 && <fieldset className="mb-4">
              <legend className="text-sm font-semibold">Include up to 3 camps (optional)</legend>
              <div className="max-h-[24dvh] overflow-y-auto">
                {camps.map(({ slug, name }) => (
                  <label key={slug} className="flex gap-3 items-center py-2 min-h-11 text-sm [overflow-wrap:anywhere]">
                    <input type="checkbox" className="size-5 shrink-0 accent-pine-600" checked={chosen.includes(slug)}
                      disabled={chosen.length >= 3 && !chosen.includes(slug)}
                      onChange={event => {
                        setStatus("");
                        setChosen(event.target.checked ? [...chosen, slug] : chosen.filter(value => value !== slug));
                      }} />
                    {name}
                  </label>
                ))}
              </div>
            </fieldset>}
            <p className="mb-4 text-sm">Anyone with the link can see the camps you select. Your saved list and notes stay private.</p>
            <div className="flex flex-wrap gap-2">
              {typeof navigator.share === "function" && <button onClick={share} className="btn-primary min-h-11"><Share2 className="size-4" /> Share invite</button>}
              <button onClick={copy} className="btn-secondary min-h-11"><Copy className="size-4" /> Copy link</button>
              <a className="btn-secondary min-h-11" href={`mailto:?subject=Join%20me%20on%20CampFit&body=${encodeURIComponent(text + "\n\n" + url)}`}><Mail className="size-4" /> Email</a>
            </div>
            <p role="status" className="text-sm mt-3">{status}</p>
            <input aria-label="Invitation link" className="input-field w-full mt-2" readOnly value={url} onFocus={event => event.target.select()} />
          </>
        )}
      </dialog>
    </>
  );
}
