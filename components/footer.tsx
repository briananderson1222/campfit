import { usePathname } from 'next/navigation';
import Link from "next/link";
import { Compass, MessageSquareHeart } from "lucide-react";
import { useCommunity } from "@/lib/community-context";
import { routes } from "@/lib/routes";
import { InstallCampFit, type InstallOptions } from "./install-campfit";
import { useLang } from "@/lib/i18n/lang-context";
import { premiumCopy } from "@/components/premium/copy";
import { contactCopy } from "@/app/contact/copy";

export function Footer({ install }: { install: InstallOptions }) {
  const inArea = usePathname().startsWith('/c/');
  const { slug } = useCommunity();
  const { lang } = useLang();
  const plans = premiumCopy(lang).link;
  const feedback = contactCopy(lang).feedbackLink;
  return (
    <footer className="mt-24 border-t border-cream-400/40 bg-pine-600 text-pine-100">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 py-12 sm:py-16">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-10 sm:gap-8">
          {/* Brand */}
          <div>
            <div className="flex items-center gap-2.5 mb-4">
              <div className="w-8 h-8 rounded-lg bg-cream-100/15 flex items-center justify-center">
                <Compass className="w-4 h-4 text-cream-100" />
              </div>
              <span className="font-display font-bold text-lg text-cream-100 tracking-tight">
                Camp<span className="text-terracotta-300">Fit</span>
              </span>
            </div>
            <p className="text-sm text-pine-200 leading-relaxed max-w-xs">
              Find local camps, compare schedules and save your picks.
            </p>
            <InstallCampFit options={install} />
          </div>

          {/* Links */}
          <div>
            <h3 className="font-display font-semibold text-cream-100 mb-4">
              Explore
            </h3>
            <div className="flex flex-col gap-2.5">
              <FooterLink href={inArea ? routes.community(slug) : routes.home()}>Browse Camps</FooterLink>
              {inArea && <FooterLink href={routes.communityCalendar(slug)}>Weekly Calendar</FooterLink>}
              <FooterLink href={routes.guides()}>Guides</FooterLink>
              <FooterLink href="/dashboard">Saved Camps</FooterLink>
              <FooterLink href="/premium">{plans}</FooterLink>
            </div>
          </div>

          {/* Info */}
          <div>
            <h3 className="font-display font-semibold text-cream-100 mb-4">
              Company
            </h3>
            <div className="flex flex-col gap-2.5">
              <FooterLink href="/provider">Add or manage a camp</FooterLink>
              <FooterLink href="/contact?topic=camp">Suggest a camp</FooterLink>
              <FooterLink href="/contact?topic=feedback">
                <span className="inline-flex items-center gap-1.5"><MessageSquareHeart className="w-4 h-4" aria-hidden />{feedback}</span>
              </FooterLink>
              <FooterLink href="/contact">Contact CampFit</FooterLink>
              <FooterLink href="/privacy">Privacy Policy</FooterLink>
              <FooterLink href="/terms">Terms of Use</FooterLink>
            </div>
          </div>
        </div>

        <div className="mt-12 pt-6 border-t border-pine-500/40 flex flex-col sm:flex-row items-center justify-between gap-3 text-sm text-pine-200">
          <p>© {new Date().getFullYear()} CampFit. Built in Denver, CO.</p>
        </div>
      </div>
    </footer>
  );
}

function FooterLink({
  href,
  children,
}: {
  href: string;
  children: React.ReactNode;
}) {
  return (
    <Link
      prefetch={false}
      href={href}
      className="text-sm text-pine-200 hover:text-cream-100 transition-colors duration-200"
    >
      {children}
    </Link>
  );
}
