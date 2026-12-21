"use client";

import { BadgeCheck, Bookmark, Gift, Link2, Sparkles } from "lucide-react";
import { useLang } from "@/lib/i18n/lang-context";
import { FREE_SAVE_LIMIT, MAX_FREE_SAVE_LIMIT, REFERRAL_BONUS, rewardProgress } from "@/lib/save-limits";
import { InviteParents } from "./invite-parents";
import { inviteCopy } from "./invite-copy";

type Choice = { name: string; slug: string };

/**
 * Referral rewards on Saved: 5 free saves plus 5 for each friend who joins,
 * verifies and saves a camp, for both families, up to 25. One bar segment per
 * reward, the next reward in one line, and the invite button.
 */
export function InviteRewards({ freeSaveLimit, isPremium, camps = [] }: { freeSaveLimit: number; isPremium: boolean; camps?: Choice[] }) {
  const copy = inviteCopy(useLang().lang);
  const progress = rewardProgress(freeSaveLimit);
  const heading = isPremium ? copy.headingPremium : progress.maxed ? copy.headingMaxed : copy.heading;
  const summary = isPremium ? copy.premium : progress.maxed ? copy.maxed : copy.next(progress.next!);
  const steps = [
    { icon: Link2, label: copy.step1 },
    { icon: BadgeCheck, label: copy.step2 },
    { icon: Bookmark, label: copy.step3 },
  ];
  return (
    <section id="invite" aria-labelledby="invite-rewards-title" className="glass-panel p-4 sm:p-5 scroll-mt-24 min-w-0 [overflow-wrap:anywhere]">
      <div className="flex items-start gap-3">
        <span className="shrink-0 rounded-2xl p-2.5 bg-pine-100 text-pine-700 dark:bg-pine-900 dark:text-pine-200">
          {progress.maxed && !isPremium ? <Sparkles aria-hidden className="size-5" /> : <Gift aria-hidden className="size-5" />}
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="invite-rewards-title" className="font-display font-bold text-lg">{heading}</h2>
          <p className="text-sm mt-1">{summary}</p>
        </div>
      </div>
      {!isPremium && (
        <div className="mt-4">
          <p className="text-sm font-semibold tabular-nums mb-1.5">{copy.progress(progress.limit, MAX_FREE_SAVE_LIMIT)}</p>
          <ol className="grid grid-cols-5 gap-1" aria-hidden>
            {Array.from({ length: progress.steps + 1 }, (_, index) => (
              <li key={index} className="min-w-0 text-center">
                <span className={"block h-2.5 rounded-full " + (index <= progress.earned ? "bg-pine-600 dark:bg-pine-400" : "bg-bark-100 dark:bg-bark-600")} />
                <span className="block text-xs mt-1 tabular-nums">{FREE_SAVE_LIMIT + REFERRAL_BONUS * index}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
      <ol aria-label={copy.steps} className="mt-4 flex flex-wrap gap-2 text-xs">
        {steps.map(({ icon: Icon, label }, index) => (
          <li key={label} className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 bg-cream-100 dark:bg-bark-600">
            <Icon aria-hidden className="size-3.5" /><span className="sr-only">{index + 1}. </span>{label}
          </li>
        ))}
      </ol>
      <div className="mt-4">
        <InviteParents fromSaved camps={camps} maxed={progress.maxed} />
      </div>
    </section>
  );
}
