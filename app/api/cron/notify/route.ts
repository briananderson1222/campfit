/**
 * Nightly notification cron — triggered by Vercel Cron.
 * Configured in vercel.json to run daily at 8am MT.
 *
 * Checks for camps with registration opening in the next 7 days
 * and sends email alerts to users who have saved them.
 */

import { runDigests } from '@/lib/weekly-digest';
import { prunePrivateData } from "@/lib/private-requests";
import { NextResponse } from "next/server";
import { sendRegistrationAlert } from "@/lib/notifications/email";
import {
  claimRegistrationAlert,
  finishRegistrationAlert,
  getRegistrationAlertRecipients,
  getUpcomingRegistrationCamps,
} from "@/lib/notification-repository";
import { legacyRecipientsToSkip } from "@/lib/registration-events-repository";
import { runRegistrationReminders } from "@/lib/registration-reminders";

export async function GET(request: Request) {
  // Verify the request comes from Vercel Cron
  const authHeader = request.headers.get("authorization");
  if (!process.env.CRON_SECRET || authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  await prunePrivateData().catch(() => console.error("Private record cleanup failed"));

  // Find camps with registration opening in the next 7 days
  const camps = await getUpcomingRegistrationCamps();

  let sent = 0;
  let failed = 0;

  for (const camp of camps) {
    // Find users who have saved this camp and have email notifications on
    const users = await getRegistrationAlertRecipients(camp.id);
    // One sender per opening: skip anyone the new reminder sender owns or already emailed.
    const skip = await legacyRecipientsToSkip(camp, users.map((user) => user.userId));

    for (const user of users) {
      if (skip.has(user.userId)) continue;
      const claim = await claimRegistrationAlert(camp, user);
      if (!claim) continue;
      try {
        await sendRegistrationAlert({
          idempotencyKey: claim.id,
          to: user.email,
          campName: camp.name,
          campSlug: camp.slug,
          communitySlug: camp.communitySlug,
          registrationDate: camp.registrationOpenDate,
          registrationTime: camp.registrationOpenTime,
          websiteUrl: camp.websiteUrl ?? "",
        });
      } catch {
        await finishRegistrationAlert(claim, "FAILED");
        failed++;
        continue;
      }
      await finishRegistrationAlert(claim, "SENT");
      sent++;
    }
  }

  // Reviewed registration date reminders: null (and absent here) while their switches are off.
  const registration = await runRegistrationReminders().catch((err) => {
    console.error("Registration reminders failed", err instanceof Error ? err.message : err);
    return { failed: 1 } as const;
  });
  const digests = await runDigests();
  return NextResponse.json({
    ...(registration ? { registration } : {}),
    ...(digests.sent || digests.failed ? { digests } : {}),
    sent,
    camps: camps.length,
    failed,
  }, { status: failed || digests.failed || registration?.failed ? 502 : 200 });
}
