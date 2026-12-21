"use client";

import { resumeAreaList } from '@/lib/use-list-history';
import Link from "next/link";
import { InstallCampFit, type InstallOptions } from "./install-campfit";
import { useRef, useState, useEffect } from "react";
import { useHydrated } from "@/lib/use-hydrated";
import { pageActivity } from '@/lib/public-metrics';
import { campaignVisit, clearCampaign } from './registration-campaign';
import { growthDeclined } from './growth';
import { usePathname, useRouter } from "next/navigation";
import {
  Compass,
  CalendarDays,
  Heart,
  Users,
  GitCompareArrows,
  Menu,
  X,
  LogIn,
  LogOut,
  User,
  LayoutDashboard,
  Crown,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { clearRecent, tabStore } from "@/lib/recent-searches";
import { cn } from "@/lib/utils";
import { useCompare } from "@/lib/compare-context";
import { useCommunity } from "@/lib/community-context";
import { routes } from "@/lib/routes";
import { LangToggle } from "@/components/lang-toggle";
import type { User as SupabaseUser } from "@supabase/supabase-js";
import { ThemeToggle } from "@/components/theme-toggle";
import { useLang } from "@/lib/i18n/lang-context";
import { premiumCopy } from "@/components/premium/copy";

export function Nav({ install }: { install: InstallOptions }) {
  const toggle = useRef<HTMLButtonElement>(null);
  const accountToggle = useRef<HTMLButtonElement>(null);
  const [signOutFailed, setSignOutFailed] = useState(false);
  const router = useRouter();
  const pathname = usePathname();
  const ready = useHydrated();
  const inArea = pathname.startsWith('/c/');
  const login = ready && pathname === "/invite"
    ? "/auth/login?next=" + encodeURIComponent(pathname + window.location.search)
    : "/auth/login";
  const { slug: communitySlug } = useCommunity();
  const { compareList } = useCompare();
  const { t, lang } = useLang();
  const plans = premiumCopy(lang).link;
  const [mobileOpen, setMobileOpen] = useState(false);
  const [user, setUser] = useState<SupabaseUser | null>(null);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [managerId, setManagerId] = useState<string | null>(null);
  const userId = user?.id;
  useEffect(() => {
    if (userId || pageActivity(pathname) || pathname === '/premium') campaignVisit(!growthDeclined(), !!userId);
  }, [pathname, userId]);
  const canManageSite = !!userId && managerId === userId;

  useEffect(() => {
    const supabase = createClient();
    // Supabase sends INITIAL_SESSION on subscription, then subsequent changes.
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, session) => {
        setUser(session?.user ?? null);
        if (!session) setManagerId(null);
        // Recent searches belong to the account that made them (lib/recent-searches.ts).
        if (event === "SIGNED_OUT") { clearRecent(tabStore()); clearCampaign(); }
      }
    );
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!userId) return;
    const controller = new AbortController();
    fetch("/api/me", { signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(data => {
        if (!controller.signal.aborted) {
          setManagerId(data?.isAdmin === true || data?.isModerator === true ? userId : null);
        }
      })
      .catch(() => { if (!controller.signal.aborted) setManagerId(null); });
    return () => controller.abort();
  }, [userId]);

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 64rem)");
    function reset() {
      setMobileOpen(false);
      setUserMenuOpen(false);
    }
    desktop.addEventListener("change", reset);
    return () => desktop.removeEventListener("change", reset);
  }, []);

  const handleSignOut = async () => {
    setSignOutFailed(false);
    try {
      const { error } = await createClient().auth.signOut();
      if (error) throw error;
      clearRecent(tabStore());
      setMobileOpen(false);
      setUserMenuOpen(false);
      router.replace("/");
      router.refresh();
    } catch {
      setSignOutFailed(true);
    }
  };

  const userInitial = user?.user_metadata?.name?.[0]?.toUpperCase()
    ?? user?.email?.[0]?.toUpperCase()
    ?? "U";

  return (
    <nav onKeyDown={event => {
      if (event.key !== "Escape") return;
      if (userMenuOpen) {
        setUserMenuOpen(false);
        accountToggle.current?.focus();
      } else if (mobileOpen) {
        setMobileOpen(false);
        toggle.current?.focus();
      }
    }} className="sticky top-[var(--safe-top)] z-50 glass-panel border-b border-cream-400/30 dark:border-bark-600/30 px-4 sm:px-6">
      <div className="mx-auto max-w-7xl flex items-center justify-between h-16">
        {/* Logo */}
        <Link href={routes.home()} className="flex items-center gap-2.5 group">
          <div className="w-9 h-9 rounded-xl bg-pine-600 flex items-center justify-center shadow-sm group-hover:shadow-md transition-shadow">
            <Compass className="w-5 h-5 text-cream-100" strokeWidth={2.5} />
          </div>
          <span className="font-display font-bold text-xl text-bark-700 dark:text-cream-100 tracking-tight">
            Camp<span className="text-terracotta-400">Fit</span>
          </span>
        </Link>

        {/* Desktop links */}
        <div className="hidden lg:flex items-center gap-1">
          <NavLink href={inArea ? routes.community(communitySlug) : routes.home()} icon={<Compass className="w-4 h-4" />}>
            {t("nav.explore")}
          </NavLink>
          {inArea && <>
          <NavLink href={routes.communityCalendar(communitySlug)} icon={<CalendarDays className="w-4 h-4" />}>
            {t("nav.calendar")}
          </NavLink>
          <NavLink href={routes.communityCompare(communitySlug, compareList)} icon={<GitCompareArrows className="w-4 h-4" />}>
            {t("nav.compare")}
          </NavLink>
          </>}
          <NavLink href="/dashboard" icon={<Heart className="w-4 h-4" />}>
            {t("nav.saved")}
          </NavLink>
          <NavLink href="/plan" icon={<Users className="w-4 h-4" />}>
            {t("nav.together")}
          </NavLink>
          <div className="w-px h-6 bg-cream-400/60 mx-2" />
          <ThemeToggle />
          <LangToggle />

          {user ? (
            <div className="relative" onBlur={event => {
              if (!event.currentTarget.contains(event.relatedTarget)) setUserMenuOpen(false);
            }}>
              <button
                ref={accountToggle}
                aria-label={t("nav.account")}
                aria-expanded={userMenuOpen}
                onClick={() => setUserMenuOpen(!userMenuOpen)}
                className="flex items-center gap-2 px-3 py-2 rounded-xl hover:bg-cream-200/60 dark:hover:bg-bark-600/60 transition-colors"
              >
                <div className="w-8 h-8 rounded-full bg-pine-600 flex items-center justify-center text-cream-100 text-sm font-bold">
                  {userInitial}
                </div>
              </button>

              {userMenuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-10"
                    onClick={() => setUserMenuOpen(false)}
                  />
                  <div className="absolute right-0 mt-2 w-48 glass-panel border border-cream-400/40 dark:border-bark-600/40 shadow-camp-hover rounded-2xl overflow-hidden z-20 animate-fade-in">
                    <div className="px-4 py-3 border-b border-cream-400/40 dark:border-bark-600/40">
                      <p className="text-xs text-bark-300 dark:text-cream-400">{t("nav.signedInAs")}</p>
                      <p className="text-sm font-medium text-bark-600 dark:text-cream-200 truncate">
                        {user.email}
                      </p>
                    </div>
                    <Link
                      href="/dashboard"
                      onClick={() => setUserMenuOpen(false)}
                      className="flex items-center gap-2 px-4 py-2.5 text-sm text-bark-500 dark:text-cream-300 hover:bg-cream-200/60 dark:hover:bg-bark-600/60 transition-colors"
                    >
                      <User className="w-4 h-4" />
                      {t("nav.myDashboard")}
                    </Link>
                    <Link
                      href="/premium"
                      prefetch={false}
                      onClick={() => setUserMenuOpen(false)}
                      className="flex items-center gap-2 px-4 py-2.5 text-sm text-bark-500 dark:text-cream-300 hover:bg-cream-200/60 dark:hover:bg-bark-600/60 transition-colors"
                    >
                      <Crown className="w-4 h-4" />
                      {plans}
                    </Link>
                    {canManageSite && (
                      <Link
                        href="/admin"
                        onClick={() => setUserMenuOpen(false)}
                        className="flex items-center gap-2 px-4 py-2.5 text-sm text-pine-600 dark:text-pine-300 font-medium hover:bg-pine-50 dark:hover:bg-pine-900/40 transition-colors"
                      >
                        <LayoutDashboard className="w-4 h-4" />
                        {t("nav.adminPortal")}
                      </Link>
                    )}
                    <button
                      onClick={handleSignOut}
                      className="flex items-center gap-2 px-4 py-2.5 text-sm text-bark-500 dark:text-cream-300 hover:bg-cream-200/60 dark:hover:bg-bark-600/60 transition-colors w-full text-left"
                    >
                      <LogOut className="w-4 h-4" />
                      {t("nav.signOut")}
                    </button>
                    {signOutFailed && <p role="alert" className="px-4 pb-3 text-sm">{t("nav.signOutFailed")}</p>}
                  </div>
                </>
              )}
            </div>
          ) : (
            <Link href={login} className="btn-primary text-sm px-4 py-2">
              <LogIn className="w-4 h-4" />
              {t("nav.signIn")}
            </Link>
          )}
        </div>

        {/* Mobile toggle */}
        <button
          ref={toggle}
          aria-label={mobileOpen ? t("nav.closeMenu") : t("nav.openMenu")}
          aria-expanded={mobileOpen}
          aria-controls={mobileOpen ? "mobile-menu" : undefined}
          className="lg:hidden p-3 rounded-xl hover:bg-cream-200 dark:hover:bg-bark-600/60 transition-colors"
          onClick={() => setMobileOpen(!mobileOpen)}
        >
          {mobileOpen ? (
            <X className="w-5 h-5 text-bark-500 dark:text-cream-300" />
          ) : (
            <Menu className="w-5 h-5 text-bark-500 dark:text-cream-300" />
          )}
        </button>
      </div>

      {/* Mobile menu */}
      {mobileOpen && (
        <div id="mobile-menu" className="lg:hidden max-h-[calc(100dvh-4.5rem-var(--safe-top)-var(--safe-bottom))] overflow-y-auto overscroll-contain pb-4 border-t border-cream-400/30 dark:border-bark-600/30 mt-1 pt-3 animate-fade-in">
          <div className="flex flex-col gap-1">
            <MobileNavLink
              href={inArea ? routes.community(communitySlug) : routes.home()}
              icon={<Compass className="w-5 h-5" />}
              onClick={() => setMobileOpen(false)}
            >
              {t("nav.exploreCamps")}
            </MobileNavLink>
            {inArea && <>
            <MobileNavLink
              href={routes.communityCalendar(communitySlug)}
              icon={<CalendarDays className="w-5 h-5" />}
              onClick={() => setMobileOpen(false)}
            >
              {t("nav.weeklyCalendar")}
            </MobileNavLink>
            <MobileNavLink
              href={routes.communityCompare(communitySlug, compareList)}
              icon={<GitCompareArrows className="w-5 h-5" />}
              onClick={() => setMobileOpen(false)}
            >
              {t("nav.compareCamps")}
            </MobileNavLink>
            </>}
            <MobileNavLink
              href="/dashboard"
              icon={<Heart className="w-5 h-5" />}
              onClick={() => setMobileOpen(false)}
            >
              {t("nav.savedCamps")}
            </MobileNavLink>
            <MobileNavLink href="/plan" icon={<Users className="w-5 h-5" />} onClick={() => setMobileOpen(false)}>
              {t("nav.together")}
            </MobileNavLink>
            <div className="mt-2 px-2 space-y-2">
              <div className="flex items-center justify-between px-1 py-1">
                <span className="text-sm text-bark-400 dark:text-cream-400 font-medium">{t("nav.theme")}</span>
                <div className="flex items-center gap-2">
                  <LangToggle className="[&_button]:min-h-11 [&_button]:min-w-11" />
                  <ThemeToggle className="p-3.5" />
                </div>
              </div>
              <InstallCampFit options={install} />
              {canManageSite && (
                <Link
                  href="/admin"
                  onClick={() => setMobileOpen(false)}
                  className="flex items-center gap-3 px-3 py-3 rounded-xl text-pine-600 dark:text-pine-300 bg-pine-50 dark:bg-pine-900/40 font-medium transition-colors"
                >
                  <LayoutDashboard className="w-5 h-5" />
                  {t("nav.adminPortal")}
                </Link>
              )}
              {user && (
                <Link href="/premium" prefetch={false} onClick={() => setMobileOpen(false)}
                  className="flex items-center gap-3 px-3 py-3 rounded-xl text-bark-500 dark:text-cream-300 hover:bg-cream-200/60 dark:hover:bg-bark-600/60 font-medium transition-colors">
                  <Crown className="w-5 h-5" />
                  {plans}
                </Link>
              )}
              {user && signOutFailed && <p role="alert" className="text-sm">{t("nav.signOutFailed")}</p>}
              {user ? (
                <button
                  onClick={handleSignOut}
                  className="btn-secondary w-full text-sm [overflow-wrap:anywhere]"
                >
                  <LogOut className="w-4 h-4" />
                  {t("nav.signOut")} ({user.email})
                </button>
              ) : (
                <Link
                  href={login}
                  onClick={() => setMobileOpen(false)}
                  className="btn-primary w-full text-sm flex items-center justify-center gap-2"
                >
                  <LogIn className="w-4 h-4" />
                  {t("nav.signIn")}
                </Link>
              )}
            </div>
          </div>
        </div>
      )}
    </nav>
  );
}

function NavLink({
  href,
  icon,
  children,
}: {
  href: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  const current = usePathname() === href.split('?')[0];
  return (
    <Link
      aria-current={current ? "page" : undefined}
      prefetch={false}
      href={href}
      onNavigate={() => resumeAreaList(href)}
      className={cn(
        "flex items-center gap-1.5 px-2 py-3 rounded-xl text-sm font-medium font-body aria-[current=page]:underline underline-offset-4",
        "text-bark-400 hover:text-bark-600 hover:bg-cream-200/60",
        "dark:text-cream-400 dark:hover:text-cream-200 dark:hover:bg-bark-600/60",
        "transition-all duration-200"
      )}
    >
      {icon}
      {children}
    </Link>
  );
}

function MobileNavLink({
  href,
  icon,
  children,
  onClick,
}: {
  href: string;
  icon: React.ReactNode;
  children: React.ReactNode;
  onClick: () => void;
}) {
  const current = usePathname() === href.split('?')[0];
  return (
    <Link
      aria-current={current ? "page" : undefined}
      prefetch={false}
      href={href}
      onNavigate={() => resumeAreaList(href)}
      onClick={onClick}
      className="flex items-center gap-3 px-3 py-3 rounded-xl aria-[current=page]:underline underline-offset-4 text-bark-500 dark:text-cream-300 hover:bg-cream-200/60 dark:hover:bg-bark-600/60 font-medium transition-colors"
    >
      {icon}
      {children}
    </Link>
  );
}
