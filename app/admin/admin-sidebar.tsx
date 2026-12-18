"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  ChartNoAxesCombined, ChevronDown, ClipboardList, Database, ExternalLink, ListChecks, LogOut,
  Menu, MessageSquareText, RefreshCw, Users, X, type LucideIcon,
} from "lucide-react";
import { areaName } from "@/lib/communities";
import { useHydrated } from '@/lib/use-hydrated';
import { cn } from "@/lib/utils";
import { ThemeToggle } from "@/components/theme-toggle";
import { createClient } from "@/lib/supabase/client";
import { ADMIN_CHAT_ID, useAdminChat } from "@/components/admin/admin-chat";

interface AdminSidebarProps {
  userEmail: string;
  pendingCount: number;
  pendingProviderCount: number;
  isAdmin: boolean;
  moderatorCommunities: string[];
}

interface Destination {
  href: string;
  label: string;
  /** Other sections that belong to this destination, such as a second queue for the same work. */
  also?: string[];
  count?: number;
  adminOnly?: boolean;
  icon?: LucideIcon;
}

interface Group {
  name: string;
  icon: LucideIcon;
  links: Destination[];
}

const checks = '/admin/crawl-failures';
const diagnostics = checks + '?show=diagnostics';
const refresh = '/admin/crawls/coverage';

// The whole admin in one place. Work is the list of open decisions and Queues
// are its full lists by kind. Directory is what CampFit has, Crawling is how
// it stays current, and Insights is how it is going.
function destinations(changes: number): { work: Destination; groups: Group[]; after: Destination[] } {
  return {
    work: { href: '/admin', label: 'Work', icon: ListChecks },
    groups: [
      { name: 'Queues', icon: ClipboardList, links: [
        { href: '/admin/review', label: 'Changes', count: changes, also: ['/admin/provider-review'] },
        { href: '/admin/trust', label: 'Staff flags' },
        { href: checks, label: 'Source checks' },
        { href: '/admin/directory?tab=drafts', label: 'Drafts and leads' },
        { href: '/admin/inbox', label: 'Private requests', adminOnly: true },
      ] },
      { name: 'Directory', icon: Database, links: [
        { href: '/admin/camps', label: 'Camps' },
        { href: '/admin/providers', label: 'Providers' },
        { href: '/admin/people', label: 'Camp staff', adminOnly: true },
        { href: '/admin/pictures', label: 'Pictures (preview)' },
      ] },
      { name: 'Crawling', icon: RefreshCw, links: [
        { href: '/admin/crawls', label: 'Crawl monitor' },
        { href: refresh, label: 'Refresh queue' },
        { href: diagnostics, label: 'Crawler diagnostics' },
        { href: '/admin/aggregators', label: 'Discovery sources' },
        { href: '/admin/crawls/usage', label: 'AI usage', adminOnly: true },
        { href: '/admin/crawls/evals', label: 'Model evaluations', adminOnly: true },
      ] },
    ],
    after: [
      { href: '/admin/insights', label: 'Insights', icon: ChartNoAxesCombined },
      { href: '/admin/users', label: 'User accounts', adminOnly: true, icon: Users },
    ],
  };
}

// The refresh queue, AI usage and model evaluations sit under the crawl
// monitor's path but are destinations of their own.
const underMonitor = /^\/admin\/crawls\/(?:coverage|usage|evals)(?:\/|$)/;

/**
 * Whether a destination is the page being shown. At most one destination
 * matches any page: a section owns the pages beneath it unless one of them is
 * a destination of its own, and the two views of the crawl-failures page are
 * told apart by the `show` parameter.
 */
export function isCurrent({ href, also = [] }: Pick<Destination, 'href' | 'also'>, pathname: string, show?: string | null) {
  if (pathname === checks) {
    const inspecting = ['diagnostics', 'failed', 'preserved'].includes(show ?? '');
    return href === (inspecting ? diagnostics : checks);
  }
  const path = href.split('?')[0];
  if (path === '/admin') return pathname === '/admin';
  return [path, ...also].some((section) =>
    pathname === section ||
    (pathname.startsWith(section + '/') && !(section === '/admin/crawls' && underMonitor.test(pathname))));
}

function AdminNavigation({ userEmail, pendingCount, pendingProviderCount, isAdmin, moderatorCommunities, close }:
  AdminSidebarProps & { close?: () => void }) {
  const pathname = usePathname();
  const show = useSearchParams().get('show');
  const router = useRouter();
  const chat = useAdminChat();
  const hydrated = useHydrated();
  const [signOutFailed, setSignOutFailed] = useState(false);
  const { work, groups, after } = destinations(pendingCount + pendingProviderCount);
  const active = (item: Destination) => isCurrent(item, pathname, show);
  const visible = (item: Destination) => isAdmin || !item.adminOnly;
  function link(item: Destination) {
    const { href, label, count, icon: Icon } = item;
    const current = active(item);
    return (
      <Link key={href} href={href} onClick={close} aria-current={current ? "page" : undefined}
        className={cn("flex items-center gap-2 rounded-xl px-3 text-sm min-h-11",
          current ? "bg-pine-100 text-pine-900 font-bold" : "text-pine-100 hover:bg-pine-600 hover:text-white")}>
        {Icon && <Icon size={17} aria-hidden />}
        {label}
        {!!count && <span className={cn("ml-auto rounded-full min-w-6 px-1.5 py-0.5 text-center text-xs font-bold",
          current ? "bg-pine-700 text-white" : "bg-pine-100 text-pine-900")}>
          {count > 99 ? "99+" : count}<span className="sr-only"> pending</span>
        </span>}
      </Link>
    );
  }

  // Ask CampFit opens in place, over whatever page you are on.
  function openAsk() {
    close?.();
    if (chat) chat.openChat();
    else router.push('/admin#ask');
  }

  async function signOut() {
    setSignOutFailed(false);
    try {
      const { error } = await createClient().auth.signOut();
      if (error) throw error;
      close?.();
      router.replace('/auth/login');
      router.refresh();
    } catch {
      setSignOutFailed(true);
    }
  }

  return <>
    <div className="flex items-center justify-between gap-2 border-b border-pine-200/25 px-5 py-4">
      <div className="min-w-0">
        <Link href="/admin" onClick={close} className="font-display text-xl font-bold text-cream-100">
          Camp<span className="text-terracotta-300">Fit</span>
        </Link>
        <p className="mt-1 text-xs text-pine-200 [overflow-wrap:anywhere]">
          {isAdmin ? 'Site admin' : 'Moderator · ' + moderatorCommunities.map(areaName).join(', ')}
        </p>
      </div>
      {close && <button aria-label="Close admin menu" className="rounded-xl p-3 hover:bg-pine-600" onClick={close}><X size={20}/></button>}
    </div>
    <nav key={isCurrent({ href: diagnostics }, pathname, show) ? diagnostics : pathname} aria-label="Admin navigation" className="flex-1 space-y-1 p-3">
      {link(work)}
      <button type="button" disabled={!hydrated} onClick={openAsk} aria-controls={chat ? ADMIN_CHAT_ID : undefined}
        aria-expanded={chat ? chat.open : undefined}
        className="flex min-h-11 w-full items-center gap-2 rounded-xl px-3 text-left text-sm text-pine-100 hover:bg-pine-600 hover:text-white">
        <MessageSquareText size={17} aria-hidden /> Ask CampFit
      </button>
      {groups.map(({name, icon: Icon, links}) => {
        const items = links.filter(visible);
        if (!items.length) return null;
        const selected = items.some(active);
        const total = items.reduce((n, item) => n + (item.count ?? 0), 0);
        return <details key={name} open={selected || (pathname === '/admin' && name === 'Queues')} className="group">
          <summary className={cn("flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-xl px-3 text-sm font-semibold hover:bg-pine-600 [&::-webkit-details-marker]:hidden",
            selected && "text-white")}>
            <Icon size={17} aria-hidden />{name}
            {!!total && <span className="rounded-full bg-pine-100 px-2 py-0.5 text-xs font-bold text-pine-900 group-open:hidden">
              {total > 99 ? "99+" : total} {total === 1 ? "change" : "changes"}
            </span>}
            <ChevronDown size={16} aria-hidden className="ml-auto transition-transform group-open:rotate-180"/>
          </summary>
          <div className="mb-2 ml-5 space-y-1 border-l border-pine-200/30 pl-2">
            {items.map(link)}
          </div>
        </details>;
      })}
      {after.filter(visible).map(link)}
    </nav>
    <div className="border-t border-pine-200/25 px-4 py-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <Link href="/" onClick={close} className="flex min-h-11 items-center gap-2 rounded-xl px-2 hover:bg-pine-600">
          <ExternalLink size={16} aria-hidden /> View site
        </Link>
        <ThemeToggle className="p-3.5 text-pine-100 hover:text-white hover:bg-pine-600 dark:text-pine-100 dark:hover:bg-pine-600"/>
      </div>
      <details className="group">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-xl px-2 text-xs text-pine-200 hover:bg-pine-600 [&::-webkit-details-marker]:hidden">
          <span className="truncate" title={userEmail}>{userEmail}</span>
          <ChevronDown size={16} aria-hidden className="ml-auto shrink-0 group-open:rotate-180"/>
        </summary>
        <button className="flex min-h-11 w-full items-center gap-2 rounded-xl px-2 hover:bg-pine-600" onClick={signOut}>
          <LogOut size={16} aria-hidden/> Sign out
        </button>
        {signOutFailed && <p role="alert" className="text-sm text-cream-100">Could not sign out. Try again.</p>}
      </details>
    </div>
  </>;
}

export function AdminSidebar(props: AdminSidebarProps) {
  const drawer = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 64rem)');
    const close = () => { if (desktop.matches) drawer.current?.close(); };
    desktop.addEventListener('change', close);
    return () => desktop.removeEventListener('change', close);
  }, []);

  return <>
    <div className="fixed top-[var(--safe-top)] left-[var(--safe-left)] right-[var(--safe-right)] z-40 flex h-14 items-center justify-between border-b border-pine-600 bg-pine-700 px-4 lg:hidden">
      <Link href="/admin" className="font-display font-bold text-cream-100">
        Camp<span className="text-terracotta-300">Fit</span> <span className="font-normal text-pine-200">Admin</span>
      </Link>
      <button aria-expanded={open} aria-controls="admin-menu" aria-label="Open admin menu"
        onClick={() => { drawer.current?.showModal(); setOpen(true); }}
        className="rounded-lg p-3 text-pine-100 hover:bg-pine-600"><Menu size={20}/></button>
    </div>
    <dialog id="admin-menu" ref={drawer} aria-label="Admin menu" onClose={() => setOpen(false)}
      onClick={event => { if (event.target === event.currentTarget) drawer.current?.close(); }}
      className="fixed inset-y-0 left-0 m-0 h-dvh max-h-dvh w-[min(19rem,93vw)] max-w-none bg-pine-700 text-pine-100 backdrop:bg-black/50">
      <div className="flex min-h-full flex-col pt-[var(--safe-top)] pb-[var(--safe-bottom)] pl-[var(--safe-left)]">
        <AdminNavigation {...props} close={() => drawer.current?.close()} />
      </div>
    </dialog>
    <aside className="sticky top-[var(--safe-top)] hidden h-[calc(100dvh-var(--safe-top)-var(--safe-bottom))] w-64 shrink-0 flex-col overflow-y-auto bg-pine-700 text-pine-100 lg:flex">
      <AdminNavigation {...props} />
    </aside>
  </>;
}
