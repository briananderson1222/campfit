"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard, ClipboardList, History, Database,
  ExternalLink, Menu, X, Users, LogOut, Building2, ShieldCheck, GitBranch,
  AlertTriangle, Globe2, Mail,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { ThemeToggle } from "@/components/theme-toggle";
import { createClient } from "@/lib/supabase/client";

interface AdminSidebarProps {
  userEmail: string;
  pendingCount: number;
  pendingProviderCount: number;
  isAdmin: boolean;
  moderatorCommunities: string[];
}

export function AdminSidebar({ userEmail, pendingCount, pendingProviderCount, isAdmin, moderatorCommunities }: AdminSidebarProps) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const router = useRouter();

  async function handleLogout() {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push('/auth/login');
    router.refresh();
  }

  const navLinks = [
    { href: "/admin", icon: <LayoutDashboard className="w-4 h-4" />, label: "Dashboard", exact: true },
    { href: "/admin/directory", icon: <Globe2 className="w-4 h-4" />, label: "Directory review" },
    { href: "/admin/review", icon: <ClipboardList className="w-4 h-4" />, label: "Review Queue", badge: pendingCount },
    { href: "/admin/provider-review", icon: <GitBranch className="w-4 h-4" />, label: "Provider Review", badge: pendingProviderCount },
    { href: "/admin/crawls", icon: <History className="w-4 h-4" />, label: "Crawl Monitor" },
    { href: "/admin/crawl-failures", icon: <AlertTriangle className="w-4 h-4" />, label: "Crawl follow-up" },
    { href: "/admin/providers", icon: <Building2 className="w-4 h-4" />, label: "Providers" },
    { href: "/admin/aggregators", icon: <Globe2 className="w-4 h-4" />, label: "Aggregators" },
    { href: "/admin/camps", icon: <Database className="w-4 h-4" />, label: "Camp Data" },
    { href: "/admin/people", icon: <Users className="w-4 h-4" />, label: "People" },
    { href: "/admin/trust", icon: <ShieldCheck className="w-4 h-4" />, label: "Trust Ops" },
    { href: "/admin/inbox", icon: <Mail className="w-4 h-4" />, label: "Private requests" },
    { href: "/admin/users", icon: <Users className="w-4 h-4" />, label: "Users" },
  ].filter((link) => isAdmin || !['/admin/inbox', '/admin/trust', '/admin/users', '/admin/people'].includes(link.href));

  const isActive = (href: string, exact = false) =>
    exact ? pathname === href : pathname === href || pathname.startsWith(href + "/");

  const SidebarContent = () => (
    <>
      <div className="px-4 py-5 border-b border-pine-600 flex items-center justify-between">
        <div>
          <Link href="/admin" onClick={() => setOpen(false)} className="font-display font-bold text-lg text-cream-100 tracking-tight">
            Camp<span className="text-terracotta-300">Fit</span>{" "}
            <span className="text-pine-300 font-normal text-sm">Admin</span>
          </Link>
          <p className="text-xs text-pine-200 mt-0.5 truncate max-w-[160px]" title={userEmail}>{userEmail}</p>
          <p className="text-[11px] text-pine-300 mt-1">
            {isAdmin ? 'Global admin' : `Moderator · ${moderatorCommunities.join(', ') || 'scoped'}`}
          </p>
        </div>
        <button
          aria-label="Close admin menu"
          className="lg:hidden p-3 rounded-lg hover:bg-pine-600 text-pine-300"
          onClick={() => setOpen(false)}
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="flex-1 px-2 py-4 space-y-1">
        {navLinks.map(({ href, icon, label, exact, badge }) => (
          <Link
            key={href}
            aria-current={isActive(href, exact) ? "page" : undefined}
            href={href}
            onClick={() => setOpen(false)}
            className={cn(
              "flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm transition-colors",
              isActive(href, exact)
                ? "bg-pine-600 text-cream-100 font-medium"
                : "text-pine-200 hover:bg-pine-600 hover:text-cream-100"
            )}
          >
            {icon}
            {label}
            {badge != null && badge > 0 && (
              <span className="ml-auto bg-terracotta-600 text-white text-xs font-bold px-1.5 py-0.5 rounded-full min-w-5 text-center">
                {badge > 99 ? "99+" : badge}
              </span>
            )}
          </Link>
        ))}
      </nav>

      <div className="px-3 py-4 border-t border-pine-600 space-y-2">
        <Link
          href="/"
          className="flex items-center gap-2 text-xs text-pine-200 hover:text-cream-100 transition-colors"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          View site
        </Link>
        <div className="flex items-center justify-between pt-1">
          <ThemeToggle className="text-pine-200 hover:text-cream-100 hover:bg-pine-600 dark:text-pine-300 dark:hover:text-pine-100 dark:hover:bg-pine-600" />
          <button
            onClick={handleLogout}
            className="flex items-center gap-1.5 text-xs text-pine-200 hover:text-red-300 transition-colors px-2 py-1.5 rounded-lg hover:bg-pine-600"
            title="Sign out"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign out
          </button>
        </div>
      </div>
    </>
  );

  return (
    <>
      {/* Mobile top bar */}
      <div className="lg:hidden fixed top-[var(--safe-top)] left-[var(--safe-left)] right-[var(--safe-right)] z-40 flex items-center justify-between px-4 h-14 bg-pine-700 border-b border-pine-600">
        <Link href="/admin" className="font-display font-bold text-cream-100">
          Camp<span className="text-terracotta-300">Fit</span>{" "}
          <span className="text-pine-300 font-normal text-sm">Admin</span>
        </Link>
        <button
          aria-expanded={open}
          aria-label="Open admin menu"
          onClick={() => setOpen(true)}
          className="p-3 rounded-lg hover:bg-pine-600 text-pine-200"
        >
          <Menu className="w-5 h-5" />
        </button>
      </div>

      {/* Mobile overlay */}
      {open && (
        <div
          className="lg:hidden fixed inset-0 z-40 bg-black/50"
          onClick={() => setOpen(false)}
        />
      )}

      {/* Mobile drawer */}
      <aside
        inert={!open}
        onKeyDown={event => { if (event.key === "Escape") setOpen(false); }}
        className={cn(
          "lg:hidden fixed inset-y-0 left-0 z-50 pt-[var(--safe-top)] pb-[var(--safe-bottom)] pl-[var(--safe-left)] overflow-y-auto w-[calc(16rem+var(--safe-left))] bg-pine-700 text-pine-100 flex flex-col transition-transform duration-200",
          open ? "translate-x-0" : "-translate-x-full"
        )}
      >
        <SidebarContent />
      </aside>

      {/* Desktop sidebar */}
      <aside className="hidden lg:flex w-56 shrink-0 bg-pine-700 text-pine-100 flex-col">
        <SidebarContent />
      </aside>
    </>
  );
}
