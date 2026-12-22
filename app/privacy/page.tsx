import { publicMetadata } from '@/lib/seo/public-metadata';
import Link from "next/link";

export const metadata = publicMetadata('/privacy', 'Privacy Policy',
  'How CampFit collects, uses and protects your information. Draft under review.');

const LAST_UPDATED = "DRAFT — 2026-12-21";

type Block =
  | { kind: "p"; text: string }
  | { kind: "list"; items: string[] };

type Section = {
  id: string;
  heading: string;
  blocks: Block[];
};

const processors: { name: string; href: string; role: string; receives: string }[] = [
  {
    name: "Supabase",
    href: "https://supabase.com/privacy",
    role: "Authentication and database (our user store)",
    receives: "Email, name, password (managed by Supabase), and your saved data",
  },
  {
    name: "Google",
    href: "https://policies.google.com/privacy",
    role: "Sign in with Google (optional)",
    receives: "Handles Google sign-in and shares your email and name with us",
  },
  {
    name: "Google Analytics",
    href: "https://policies.google.com/technologies/partner-sites",
    role: "Optional audience reports on public camp pages",
    receives: "After opt-in, cookie identifiers, device and browser information, request IP for approximate location, the public page address, campaign tags, the linking page and selected actions",
  },
  {
    name: "Google AdSense",
    href: "https://policies.google.com/technologies/ads",
    role: "Ads for visitors who are not signed in, when ads are on",
    receives: "IP address, browser details, the public page address and advertising cookies",
  },
  {
    name: "Stripe",
    href: "https://stripe.com/privacy",
    role: "Payment processing (Premium)",
    receives: "Your email, CampFit account ID, and card details you enter on Stripe",
  },
  {
    name: "Resend",
    href: "https://resend.com/legal/privacy-policy",
    role: "Email delivery",
    receives: "Email addresses, camp alert details and messages you send to CampFit",
  },
  {
    name: "Vercel",
    href: "https://vercel.com/legal/privacy-policy",
    role: "Website hosting and cookieless Web Analytics",
    receives: "Standard request data (e.g., IP, browser) and aggregate analytics",
  },
];

const sections: Section[] = [
  {
    id: "who-we-are",
    heading: "1. Who we are",
    blocks: [
      {
        kind: "p",
        text:
          "CampFit (“CampFit,” “we,” “us,” or “our”) operates the website at https://camp.fit, a directory that helps parents in Colorado discover kids’ camps and save the ones they are interested in. This policy explains what personal information we collect, why we collect it, who we share it with, and the choices you have.",
      },
      {
        kind: "p",
        text:
          "If you only browse the camp directory without signing in, we do not require you to give us any personal information. Most of the data described below is collected only when you create an account and save camps.",
      },
    ],
  },
  {
    id: "info-we-collect",
    heading: "2. Information we collect",
    blocks: [
      {
        kind: "p",
        text:
          "Account and profile information. When you create an account we collect your email address (required to sign in and send the alerts you ask for) and, if you use Google, the name Google returns.",
      },
      {
        kind: "p",
        text:
          "Authentication is handled by Supabase. You can sign in with an email and password, or with your Google account. If you use Google, Google shares your email and name with us to create your account. We do not request, receive, or store your Google profile photo, contacts, or any other Google data. Passwords are managed entirely by Supabase; we never see or store your password.",
      },
      {
        kind: "p",
        text:
          "Saved camps and notes. When you save a camp we store which camps you saved, the date, sessions you add to your private summer plan, any private notes you attach, and your per-camp notification preferences.",
      },
      {
        kind: "p",
        text:
          "Parent feedback. We store your account ID, camp, year, answer, optional tags and attendance confirmation. Attendance is self-reported. We ask for no child details or comments. We count each account’s latest answer from this year or last. After five accounts answer, visitors see the total and percentage who would return. Tags appear after five accounts choose them. We keep names private and exclude answers from analytics. On a listed camp’s page, you can edit recent answers and remove older ones.",
      },
      {
        kind: "p",
        text:
          "Invitations. Anyone with your link can see the public camps you choose and an invitation code. When a new parent signs up through a referral, we associate the two account IDs and record when they signed up and when the reward is earned. Each friend who joins, verifies their email and saves a camp gives both families 5 more free saves, up to 25. The change in save limit may tell the inviter someone qualified. Staff see only totals, such as how many referrals qualified, never who invited whom. We do not show either family the other’s email, saved list, notes or registration activity. CampFit does not access your contacts.",
      },
      {
        kind: "p",
        text:
          "Shared plans. When you invite one or two parents we store a one-way check of each email with an invitation code for up to seven days. If you open a link while signed out, this tab can restore it for 15 minutes during sign-in. Acceptance connects the invited account and removes its code and email check. All participants, including a third parent invited when the plan was created, see the selected area, availability, activities, preferred hours and any interest or attendance marks in that plan. Any participant can delete the plan for everyone. Plans expire after August. We do not ask for child names.",
      },
      {
        kind: "p",
        text:
          "Household plans. Where offered, you can plan for up to four campers on one page. Until you choose to keep the plan in your account, it stays in that browser tab and nothing is sent to us. If you keep it, we store a camper number (“Camper 1”), care hours and weekdays, an optional age or fall grade, the district calendar or summer dates you choose, days you mark as needing care, family care or travel, and which saved sessions each camper attends with your planned, registered, waitlisted or backup label. We never ask for children’s names, birth dates, schools or addresses. Household plans are visible only to your account. They are not shared with Plan together participants and are not used in invitations, emails or public counts. A calendar export includes camper numbers only if you ask. Delete a household plan at any time from its page; deleting it keeps your saved camps. Household plans are deleted automatically after September 30 of their summer.",
      },
      {
        kind: "p",
        text:
          "Followed searches and date watches. We store the camp and year for a date watch. For searches we store the area, the filters you choose (including age band, neighborhood, week, activity and budget) and which matches you have seen. If you start following while signed out, we temporarily keep the filters in your browser tab to restore them after sign-in for up to 15 minutes. We exclude free-text searches. Unfollow in Saved to remove a search or date watch. Notification preferences. We store your email preferences for saved camps and record whether we sent each registration alert. You can change these preferences in your dashboard. We do not send push or SMS notifications.",
      },
      {
        kind: "p",
        text:
          "Payment information. Premium payments are processed entirely by Stripe on Stripe-hosted pages. Your card number and payment details are entered on Stripe and never pass through or get stored on CampFit servers. To decide and show your Premium access, we store your account tier (Free or Premium) and whether it comes from a payment or a complimentary grant, and the Stripe records behind it: your Stripe customer ID; each subscription's ID, price, status, start, renewal, cancellation and end dates; each Checkout session's ID, plan, link, status and expiry; any season pass's amount, currency, payment reference, status and dates; whether each subscription invoice was paid or failed and when; and the ID, type and processing outcome of each billing event Stripe sends us. These records never include card details. They are kept while your account exists and deleted with it, except that billing event IDs, types and outcomes stay without the link to your account. Stripe keeps its own records as described below. We send Stripe your email and CampFit account ID so it can create your customer record.",
      },
      {
        kind: "p",
        text:
          "Communications. We use Resend for registration alerts and optional weekly emails. We store the confirmed address, consent time and IDs of camps already included to avoid repeats. Weekly emails include a count and a private unsubscribe link. Stop them in Saved or from the email. Resend receives the email address and camp names needed for delivery. Following a search does not subscribe you to email.",
      },
      {
        kind: "p",
        text:
          "Camp problem reports. If you report a problem on a camp listing, we store your email address and the description you submit so we can follow up and correct the listing.",
      },
      {
        kind: "p",
        text:
          "Technical information and cookies. When you sign in, Supabase sets secure session cookies so you stay logged in (strictly necessary). We store a small, non-tracking language-preference cookie. Your light/dark theme choice is stored in your browser, not sent to us. Our host, Vercel, processes standard request data (such as IP address and browser type) to serve and secure the site. CampFit keeps daily public page and action totals for 90 days without account IDs, visitor IDs, URLs or search terms. These include searches with and without results, successful saves and clicks on sessions. We also count opens of new matches and whether a search led to a save, plan addition or provider click. This uses a 30-minute cutoff stored in your tab. Only the action name is sent. We skip these counts when the browser sends Global Privacy Control or Do Not Track. We also keep daily totals of invitation and Premium steps, such as opening or copying an invite, viewing Premium, choosing a plan, starting or cancelling checkout and opening billing, of planner and alert actions, and of yes or no answers to “Did you find what you needed?” after a search. Only the step name is sent, from any page including private ones, never the page address, invite code, price, account or payment details, and nothing goes to another company. We skip these when the browser sends Global Privacy Control or Do Not Track, or when you declined optional analytics, and delete them after 90 days. Subscription totals come from our billing records, not your browser. We use Vercel Web Analytics and Vercel Speed Insights, privacy-focused, cookieless tools that measure aggregate public page views, filter opens, clicks to providers, calendar exports and performance (Web Vitals). They do not use cross-site tracking cookies or build advertising profiles.",
      },
      {
        kind: "p",
        text:
          "If you allow analytics, we remember the first registration promotion link you follow for up to 24 hours in your browser. If you create and confirm an account during that time, CampFit can show site admins the source (such as email or social) and the public directory you opened on your account for 90 days. We do not send account details to Google.",
      },
      {
        kind: "p",
        text:
          "Optional Google Analytics. When enabled, we ask before loading Google Analytics on the home page, directory, calendar, comparison and camp pages. We remember your choice in this browser for 180 days. If you agree, Google can use first-party cookies for up to 180 days to estimate returning visitors. Google processes your IP address to estimate your city. We send the address of the public page you view (an area, its calendar or a camp listing), campaign tags from the link or ad that brought you (such as utm_source or an ad click ID), the address of the linking page without its query string, and actions such as successful searches, saves and provider clicks. We exclude search text, filters, ZIP codes, private pages and account IDs. Advertising personalization and Google signals are disabled. Change your choice at the top of this page. Declining clears these analytics cookies. We honor Global Privacy Control and Do Not Track.",
      },
      {
        kind: "p",
        text:
          "Ads. We may show one small Google ad on the home page, community pages and camp pages to visitors in the United States who are not signed in. Signed-in accounts, free or paid, never load ads. We ask Google not to personalize them and send no account details, searches, filters or saved camps. When an ad loads, Google receives your IP address, browser details and the page address, and Google and its partners may use cookies to limit repeats, measure ads and prevent fraud. We load no ads when you decline optional analytics or your browser sends Global Privacy Control or Do Not Track. You can manage Google’s ads at adssettings.google.com, and the Google AdSense link in section 4 explains how Google uses this data.",
      },
      {
        kind: "p",
        text:
          "Provider counts. Where offered, we count clicks from a public camp page to that provider, and directory searches that found no camps by area, summer week and activity. We store only daily totals for each listing or area, never a visitor, account, IP address, search text, ZIP code or location. We skip these counts when the browser sends Global Privacy Control or Do Not Track, or when you declined optional analytics, and delete the totals after 90 days. An approved camp representative sees four-week totals for their own listings and area, with any count under 10 hidden. Corrections and “Confirm unchanged” statements a representative sends are kept with the listing’s review history.",
      },
      {
        kind: "p",
        text:
          "We do not ask for children’s names or birth dates to follow searches. Nearby search uses a ZIP code or, with your permission, your device’s location. CampFit calculates distances in your browser. We do not send your device coordinates or ZIP to our servers or analytics, save it to your account or use session replay.",
      },
    ],
  },
  {
    id: "how-we-use",
    heading: "3. How we use your information",
    blocks: [
      { kind: "p", text: "We use your information only to:" },
      {
        kind: "list",
        items: [
          "create and secure your account and keep you signed in;",
          "show and manage your saved camps and notes;",
          "show new matches in Saved and send registration alerts you request,",
          "process and manage your optional Premium subscription;",
          "respond to camp problem reports and support requests; and",
          "operate, maintain, secure, and improve the website.",
        ],
      },
      {
        kind: "p",
        text:
          "We do not sell your personal information, and we do not share it for cross-context behavioral advertising.",
      },
    ],
  },
  {
    id: "children",
    heading: "5. Children’s privacy (COPPA)",
    blocks: [
      {
        kind: "p",
        text:
          "CampFit is a service for parents and other adults, not for children. It is directed to adults researching camps for kids; we do not offer accounts to, or knowingly direct our service at, children under 13.",
      },
      {
        kind: "p",
        text:
          "CampFit is a discovery tool. We do not collect a child’s name, photo, date of birth, or contact information, and registration happens directly on each camp provider’s own website — not on CampFit. The care comparison uses optional age and grade inputs on your device. These inputs are cleared when you leave the page.",
      },
      {
        kind: "p",
        text:
          "We do not knowingly collect personal information from children under 13. If you believe a child has provided us personal information, contact us and we will delete it.",
      },
    ],
  },
  {
    id: "retention",
    heading: "6. Data retention",
    blocks: [
      {
        kind: "p",
        text:
          "We keep your account and saved data for as long as your account is active. Camp problem reports are retained so we can maintain accurate listings. Stripe retains billing records under its own policies and applicable law. Some records are deleted automatically each day: messages sent through the contact form after 30 days, daily page, action, growth and provider totals after 90 days, shared plans after their season, and household plans after September 30 of their summer. There is no automated deletion schedule for the rest of your account and saved data; if you ask us to delete your account, we will do so manually.",
      },
    ],
  },
  {
    id: "your-rights",
    heading: "7. Your choices and rights",
    blocks: [
      { kind: "p", text: "Today you can, on your own:" },
      {
        kind: "list",
        items: [
          "view and edit your saved camps and notes from your dashboard;",
          "remove individual saved camps;",
          "change or remove your parent feedback on each camp page;",
          "manage or cancel your Premium subscription through Stripe’s billing portal; and",
          "unfollow searches and turn off registration alerts in Saved.",
        ],
      },
      {
        kind: "p",
        text:
          "Some rights are not yet self-service. There is currently no button to delete your entire account or to download all of your data. To exercise those rights today — including access, correction, deletion, or a copy of your data — use the contact form in section 10. We handle requests manually. We honor these requests regardless of where you live and will not discriminate against you for exercising a privacy right.",
      },
    ],
  },
  {
    id: "email",
    heading: "8. Email communications (CAN-SPAM)",
    blocks: [
      {
        kind: "p",
        text:
          "You can turn off registration emails for individual camps in Saved. Account messages such as email verification are separate. New search matches appear only in Saved.",
      },
    ],
  },
  {
    id: "colorado",
    heading: "9. Colorado Privacy Act and other laws",
    blocks: [
      {
        kind: "p",
        text:
          "CampFit is built in Denver and primarily serves Colorado families. The Colorado Privacy Act grants residents rights to access, correct, delete, and obtain a portable copy of their data, and to opt out of targeted advertising, sale, and certain profiling.",
      },
      {
        kind: "p",
        text:
          "Based on our size and how little data we handle, we most likely fall below the Act’s applicability thresholds. Even so, we honor the core rights above for all users, we do not sell personal data, and we do not use it for targeted advertising. If you are in another state or country with similar rights, contact us and we will honor equivalent requests.",
      },
    ],
  },
  {
    id: "contact",
    heading: "10. How to contact us",
    blocks: [
      {
        kind: "p",
        text:
          "We compare your confirmed email domain with public camp websites to suggest listings. Staff independently check your authority for each listing. Provider access requests record the confirmed work email, listing, decision and official evidence. Pending requests expire after 30 days. Approved access lasts up to a year. The access record drops the email on closure or during daily cleanup after expiry. We keep the account reference and decision for auditing. Local reviewers receive proposed changes, comments on proposed details, website check requests and public sources. Site admins handle new camp requests privately. Site admins receive privacy and provider requests in a private inbox with your confirmed email address. We remove these records on resolution or during daily cleanup after 30 days. We also use Resend to forward a copy to the owner when configured. Keep private account details out of public listing corrections.",
      },
    ],
  },
  {
    id: "changes",
    heading: "11. Changes to this policy",
    blocks: [
      {
        kind: "p",
        text:
          "We may update this policy as CampFit evolves — for example, if we activate a feature that collects new information. When we make material changes we will update the “Last updated” date above and, where appropriate, notify you. Because this is a draft, expect it to change before it becomes effective.",
      },
    ],
  },
];

function Blocks({ blocks }: { blocks: Block[] }) {
  return (
    <>
      {blocks.map((block, i) =>
        block.kind === "p" ? (
          <p
            key={i}
            className="text-bark-500 dark:text-cream-400 leading-relaxed mb-4"
          >
            {block.text}
          </p>
        ) : (
          <ul
            key={i}
            className="list-disc pl-6 mb-4 space-y-1.5 text-bark-500 dark:text-cream-400"
          >
            {block.items.map((item, j) => (
              <li key={j} className="leading-relaxed">
                {item}
              </li>
            ))}
          </ul>
        )
      )}
    </>
  );
}

export default function PrivacyPolicyPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 sm:px-6 py-12 sm:py-16">
      {/* Draft banner */}
      <div
        role="status"
        className="mb-10 rounded-2xl border border-terracotta-300/60 bg-terracotta-50 dark:bg-terracotta-500/10 px-5 py-4"
      >
        <p className="font-display font-bold text-terracotta-600 dark:text-terracotta-300 mb-1">
          Draft — under review
        </p>
        <p className="text-sm text-bark-500 dark:text-cream-400 leading-relaxed">
          {
            "This privacy policy is a working draft prepared from a review of the CampFit codebase. It is being reviewed by the owner and legal counsel, is not yet in effect, and is not legal advice."
          }
        </p>
      </div>

      <h1 className="font-display text-4xl sm:text-5xl font-extrabold text-bark-700 dark:text-cream-200 tracking-tight mb-3">
        Privacy Policy
      </h1>
      <p className="text-sm text-bark-300 dark:text-cream-500 mb-2">
        {"Effective date: to be set upon publication"}
      </p>
      <p className="text-sm text-bark-300 dark:text-cream-500 mb-10">
        {"Last updated: "}
        {LAST_UPDATED}
      </p>

      {/* Section 1 & 2 & 3 */}
      {sections.slice(0, 3).map((section) => (
        <section key={section.id} id={section.id} className="mb-10">
          <h2 className="font-display text-2xl font-bold text-bark-700 dark:text-cream-200 mb-4">
            {section.heading}
          </h2>
          <Blocks blocks={section.blocks} />
        </section>
      ))}

      {/* Section 4: processors table */}
      <section id="processors" className="mb-10">
        <h2 className="font-display text-2xl font-bold text-bark-700 dark:text-cream-200 mb-4">
          {"4. Service providers we share data with"}
        </h2>
        <p className="text-bark-500 dark:text-cream-400 leading-relaxed mb-4">
          {
            "We share personal information only with the vendors that make CampFit work, and only for the purposes above. Each is bound by its own privacy commitments."
          }
        </p>
        <div className="overflow-x-auto rounded-2xl border border-cream-400/50 dark:border-bark-600/50">
          <table className="w-full text-sm text-left">
            <thead className="bg-cream-200/70 dark:bg-bark-700/40 text-bark-600 dark:text-cream-300">
              <tr>
                <th className="px-4 py-3 font-semibold">Provider</th>
                <th className="px-4 py-3 font-semibold">What it does</th>
                <th className="px-4 py-3 font-semibold">What it receives</th>
              </tr>
            </thead>
            <tbody className="text-bark-500 dark:text-cream-400">
              {processors.map((p) => (
                <tr
                  key={p.name}
                  className="border-t border-cream-400/40 dark:border-bark-600/40 align-top"
                >
                  <td className="px-4 py-3">
                    <a
                      href={p.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-pine-600 dark:text-pine-300 font-medium underline underline-offset-2"
                    >
                      {p.name}
                    </a>
                  </td>
                  <td className="px-4 py-3">{p.role}</td>
                  <td className="px-4 py-3">{p.receives}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-bark-500 dark:text-cream-400 leading-relaxed mt-4">
          {
            "We also use AI providers (Anthropic, Google Gemini, and Z.AI) only to help gather and organize public information about camps for the directory. These providers are not given your account or personal information."
          }
        </p>
      </section>

      {/* Remaining sections 5-11 */}
      {sections.slice(3).map((section) => (
        <section key={section.id} id={section.id} className="mb-10">
          <h2 className="font-display text-2xl font-bold text-bark-700 dark:text-cream-200 mb-4">
            {section.heading}
          </h2>
          <Blocks blocks={section.blocks} />
          {section.id === "contact" && <Link className="underline font-bold" href="/contact">Contact CampFit</Link>}
        </section>
      ))}
    </div>
  );
}
