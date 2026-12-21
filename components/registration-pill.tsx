"use client";

import { formatCampDate, formatRegistrationDate, listingZone } from "@/lib/date-format";
import { denverDate, STATUS_CONFIG, type Camp, type RegistrationStatus } from "@/lib/types";
import { cn } from "@/lib/utils";
import { PillTip } from "./pill-tip";

type Registration = Pick<Camp, "registrationStatus" | "registrationOpenDate" | "registrationOpenTime">
  & { communitySlug?: string | null }
  & Partial<Pick<Camp, "registrationSeen" | "registrationSeenAt" | "pageDownSince">>;

/** A reading older than this is not shown: registration can close or fill within weeks. */
export const SEEN_DAYS = 45;

const day = (iso: string) => formatCampDate(denverDate(new Date(iso)), { month: "short", day: "numeric" });

/**
 * How CampFit knows, in one sentence: what the camp's website said when
 * CampFit last read it, or that the website isn't loading. Nothing when
 * CampFit has no reading of its own.
 */
export function registrationEvidence(camp: Registration): string | null {
  if (camp.pageDownSince) return `The camp’s website hasn’t loaded since ${day(camp.pageDownSince)}. Call the camp to confirm.`;
  // An old reading says little about a status that changes in weeks.
  if (!camp.registrationSeen || !camp.registrationSeenAt ||
      Date.now() - Date.parse(camp.registrationSeenAt) > SEEN_DAYS * 86_400_000) return null;
  if (camp.registrationSeen === camp.registrationStatus) return `CampFit last saw this on the camp’s website on ${day(camp.registrationSeenAt)}.`;
  return `When CampFit read the camp’s website on ${day(camp.registrationSeenAt)}, it showed “${STATUS_CONFIG[camp.registrationSeen].label}”. Confirm with the camp.`;
}

/** What a registration status means to a family, in one or two sentences. */
export function registrationNote(camp: Registration): string {
  const opens = camp.registrationOpenDate && formatRegistrationDate(camp.registrationOpenDate, camp.registrationOpenTime,
    { month: "long", day: "numeric", year: "numeric" }, listingZone(camp));
  const notes: Record<RegistrationStatus, string> = {
    OPEN: "Registration is open on the provider’s site. CampFit can’t see how many spots are left, so check before you plan around a session.",
    COMING_SOON: opens
      ? `Registration opens ${opens}. Follow the camp to hear if that date changes.`
      : "Registration hasn’t opened yet. Follow the camp to hear when it does.",
    WAITLIST: "Sessions are full. The provider is taking names for a waitlist.",
    FULL: "The provider lists this camp as full.",
    CLOSED: "Registration has closed for this season.",
    UNKNOWN: "CampFit couldn’t confirm whether registration is open. Check the provider’s site.",
  };
  return notes[camp.registrationStatus];
}

/** The registration status pill, with what it means on hover or tap. */
export function RegistrationPill({ camp, className }: { camp: Registration; className?: string }) {
  const status = STATUS_CONFIG[camp.registrationStatus];
  const label = camp.registrationStatus === "COMING_SOON" && camp.registrationOpenDate
    ? `Opens ${formatRegistrationDate(camp.registrationOpenDate, camp.registrationOpenTime, undefined, listingZone(camp))}`
    : status.label;
  return (
    <PillTip pill={
      <span className={cn("badge badge-contrast max-w-full whitespace-normal", status.color, className)}>
        <span className="sr-only">Registration: </span>{label}
      </span>
    }>
      <p className="font-semibold text-bark-700 dark:text-cream-100">Registration · {label}</p>
      <p className="mt-1">{registrationNote(camp)}</p>
      {registrationEvidence(camp) && <p data-registration-evidence className="mt-1">{registrationEvidence(camp)}</p>}
    </PillTip>
  );
}
