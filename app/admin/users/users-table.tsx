"use client";

import { areaName } from '@/lib/communities';
import { useState } from "react";
import { Shield, ShieldOff, Crown, CalendarDays, Gift, User as UserIcon } from "lucide-react";
import type { PremiumAccess } from "@/lib/admin/user-repository";
import { cn } from "@/lib/utils";
import { Button, Checkbox, Dialog } from "@kontourai/ui/react";

interface UserRow {
  id: string;
  email: string;
  name: string | null;
  createdAt: string;
  campaign?: string | null;
  lastSignInAt: string | null;
  tier: "FREE" | "PREMIUM" | null;
  premium: PremiumAccess;
  isAdmin: boolean | null;
  configuredAdmin?: boolean;
  assignments: Array<{ communitySlug: string; role: "ADMIN" | "MODERATOR" }>;
  savedCount: number;
}

interface ConfirmModal {
  userId: string;
  email: string;
  action: "make_admin" | "remove_admin" | "upgrade" | "downgrade" | "save_moderators";
}

const PREMIUM_SOURCES = [
  { key: "subscription", label: "Subscription", Icon: Crown },
  { key: "season", label: "Season pass", Icon: CalendarDays },
  { key: "complimentary", label: "Complimentary", Icon: Gift },
] as const;

const isPremium = (user: Pick<UserRow, "premium">) =>
  user.premium.subscription || user.premium.season || user.premium.complimentary;

export function UsersTable({ initialUsers, communities }: { initialUsers: UserRow[]; communities: string[] }) {
  const [users, setUsers] = useState(initialUsers);
  const [search, setSearch] = useState("");
  const [tierFilter, setTierFilter] = useState<"ALL" | "FREE" | "PREMIUM">("ALL");
  const [accessFilter, setAccessFilter] = useState<"ALL" | "ADMIN" | "MODERATOR" | "NONE">("ALL");
  const [confirm, setConfirm] = useState<ConfirmModal | null>(null);
  const [loading, setLoading] = useState<string | null>(null);

  const ACTION_CONFIG: Record<ConfirmModal["action"], {
    label: string; description: string;
  }> = {
    make_admin: {
      label: "Grant Admin Access",
      description: "This user will be able to access the admin portal and manage camps.",
    },
    remove_admin: {
      label: "Revoke Admin Access",
      description: "Community moderator assignments will stay in place.",
    },
    upgrade: {
      label: "Grant complimentary Premium",
      description: "Premium without payment. It stays if a paid subscription ends.",
    },
    downgrade: {
      label: "Remove complimentary Premium",
      description: "A paid subscription or season pass keeps Premium.",
    },
    save_moderators: {
      label: "Save Moderator Communities",
      description: "Select the communities this user can moderate. Clear all to remove moderator access. Global admin access is separate.",
    },
  };
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  function openAction(user: UserRow, action: ConfirmModal["action"]) {
    setError('');
    setNotice('');
    setSelected(user.assignments.filter(a => a.role === 'MODERATOR').map(a => a.communitySlug));
    setConfirm({ userId: user.id, email: user.email, action });
  }

  async function applyAction(modal: ConfirmModal) {
    setLoading(modal.userId);
    setError("");

    const patch: Record<string, unknown> = {};
    if (modal.action === "make_admin") patch.isAdmin = true;
    if (modal.action === "remove_admin") patch.isAdmin = false;
    if (modal.action === "upgrade") patch.tier = "PREMIUM";
    if (modal.action === "downgrade") patch.tier = "FREE";
    if (modal.action === "save_moderators") {
      patch.assignments = selected.map(communitySlug => ({ communitySlug, role: "MODERATOR" }));
    }

    try {
      const res = await fetch(`/api/admin/users/${modal.userId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...patch, email: modal.email }),
      });
      const result = await res.json().catch(() => null);
      if (!res.ok || !result?.ok) throw new Error(result?.error ?? "Could not save changes. Please try again.");
      setConfirm(null);
      setNotice(`Saved changes for ${modal.email}.`);

      setUsers(prev => prev.map(u =>
        u.id === modal.userId ? {
          ...u,
          ...patch,
          ...(modal.action === "upgrade" || modal.action === "downgrade"
            ? { premium: { ...u.premium, complimentary: modal.action === "upgrade" } }
            : null),
          ...(modal.action === "save_moderators"
            ? { assignments: [...u.assignments.filter(a => a.role !== "MODERATOR"), ...patch.assignments as UserRow["assignments"]] }
            : null),
        } : u
      ));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save changes.");
    } finally {
      setLoading(null);
    }
  }

  const fmt = (d: string | null) => d
    ? new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
    : "—";

  const filteredUsers = users.filter((user) => {
    const query = search.trim().toLowerCase();
    const matchesSearch = !query
      || user.email.toLowerCase().includes(query)
      || (user.name ?? "").toLowerCase().includes(query)
      || user.assignments.some((assignment) => assignment.communitySlug.toLowerCase().includes(query));

    const matchesTier = tierFilter === "ALL" || (isPremium(user) ? "PREMIUM" : "FREE") === tierFilter;

    const hasModeratorAssignments = user.assignments.some(a => a.role === "MODERATOR");
    const matchesAccess = accessFilter === "ALL"
      || (accessFilter === "ADMIN" && !!user.isAdmin)
      || (accessFilter === "MODERATOR" && hasModeratorAssignments)
      || (accessFilter === "NONE" && !user.isAdmin && !hasModeratorAssignments);

    return matchesSearch && matchesTier && matchesAccess;
  });

  return (
    <>
      <div className="glass-panel p-4 space-y-3">
        <div className="flex flex-col gap-3 md:flex-row md:items-end">
          <div className="flex-1">
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-bark-300">Search</label>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Email, name, or community"
              aria-label="Search accounts" className="w-full rounded-lg border border-cream-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="w-full md:w-44">
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-bark-300">Tier</label>
            <select aria-label="Tier" value={tierFilter} onChange={(e) => setTierFilter(e.target.value as typeof tierFilter)} className="w-full rounded-lg border border-cream-300 px-3 py-2 text-sm">
              <option value="ALL">All tiers</option>
              <option value="FREE">Free</option>
              <option value="PREMIUM">Premium</option>
            </select>
          </div>
          <div className="w-full md:w-48">
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-bark-300">Access</label>
            <select aria-label="Access" value={accessFilter} onChange={(e) => setAccessFilter(e.target.value as typeof accessFilter)} className="w-full rounded-lg border border-cream-300 px-3 py-2 text-sm">
              <option value="ALL">All access</option>
              <option value="ADMIN">Admins</option>
              <option value="MODERATOR">Moderators</option>
              <option value="NONE">No admin access</option>
            </select>
          </div>
        </div>
        <p className="text-xs text-bark-400">
          Showing {filteredUsers.length} of {users.length} users
        </p>
      </div>

      {notice && <p role="status" className="text-sm text-pine-600">{notice}</p>}
      <div className="admin-bleed overflow-x-auto rounded-xl border border-cream-300">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-cream-200 border-b border-cream-300">
              <th className="text-left px-4 py-3 text-xs font-semibold text-bark-400 uppercase tracking-wide">User</th>
              <th className="text-left px-4 py-3 text-xs font-semibold text-bark-400 uppercase tracking-wide">Joined</th>
              <th className="text-left px-4 py-3 text-xs font-semibold text-bark-400 uppercase tracking-wide">Last seen</th>
              <th className="text-left px-4 py-3 text-xs font-semibold text-bark-400 uppercase tracking-wide">Tier</th>
              <th className="text-left px-4 py-3 text-xs font-semibold text-bark-400 uppercase tracking-wide">Saves</th>
              <th className="text-left px-4 py-3 text-xs font-semibold text-bark-400 uppercase tracking-wide">Admin</th>
              <th className="text-left px-4 py-3 text-xs font-semibold text-bark-400 uppercase tracking-wide">Moderator Communities</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody className="divide-y divide-cream-200">
            {filteredUsers.map(u => (
              <tr key={u.id} className={cn("bg-white hover:bg-cream-50 transition-colors", loading === u.id && "opacity-50 pointer-events-none")}>
                <td className="px-4 py-3">
                  <div className="font-medium text-bark-700">{u.name ?? u.email.split("@")[0]}</div>
                  <div className="text-xs text-bark-400">{u.email}</div>
                </td>
                <td className="px-4 py-3 text-bark-500">{fmt(u.createdAt)}{u.campaign && <span className="block text-xs font-bold">Preview · {u.campaign}</span>}</td>
                <td className="px-4 py-3 text-bark-400">{fmt(u.lastSignInAt)}</td>
                <td className="px-4 py-3">
                  <div className="flex flex-wrap gap-1">
                    {PREMIUM_SOURCES.filter(source => u.premium[source.key]).map(({ key, label, Icon }) => (
                      <span key={key} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-amber-50 text-amber-600 border border-amber-200">
                        <Icon className="w-3 h-3" aria-hidden />{label}
                      </span>
                    ))}
                    {!isPremium(u) && (
                      <span className="inline-flex px-2 py-0.5 rounded-full text-xs font-medium bg-cream-200 text-bark-400 border border-cream-300">FREE</span>
                    )}
                  </div>
                </td>
                <td className="px-4 py-3 text-bark-500">{u.savedCount}</td>
                <td className="px-4 py-3">
                  {u.isAdmin
                    ? <span className="inline-flex items-center gap-1 text-xs font-medium text-pine-600"><Shield className="w-3.5 h-3.5" /> Admin</span>
                    : <span className="text-xs text-bark-300">—</span>
                  }
                </td>
                <td className="px-4 py-3">
                  <div className="space-y-2">
                    <button className="text-xs font-semibold text-pine-600 hover:underline" onClick={() => openAction(u, "save_moderators")}>
                      Edit communities
                    </button>
                    <div className="flex flex-wrap gap-1">
                      {u.assignments.filter(a => a.role === "MODERATOR").map(assignment => (
                        <span key={`${u.id}-${assignment.communitySlug}`} className="inline-flex rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-700 border border-sky-200">
                          {assignment.communitySlug}
                        </span>
                      ))}
                    </div>
                  </div>
                </td>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2 justify-end">
                    {u.premium.complimentary ? (
                      <button
                        onClick={() => openAction(u, "downgrade")}
                        className="text-xs text-bark-400 hover:text-red-500 transition-colors"
                      >
                        Remove complimentary
                      </button>
                    ) : (
                      <button
                        onClick={() => openAction(u, "upgrade")}
                        className="text-xs text-pine-500 hover:text-pine-700 font-medium transition-colors"
                      >
                        {isPremium(u) ? "Grant complimentary" : "Upgrade"}
                      </button>
                    )}
                    {u.configuredAdmin ? (
                      <span className="text-xs text-bark-500">Admin via ADMIN_EMAILS</span>
                    ) : u.isAdmin ? (
                      <button
                        onClick={() => openAction(u, "remove_admin")}
                        className="text-xs text-bark-400 hover:text-red-500 transition-colors"
                      >
                        <ShieldOff className="inline w-3.5 h-3.5" /> Revoke admin
                      </button>
                    ) : (
                      <button
                        onClick={() => openAction(u, "make_admin")}
                        className="text-xs text-bark-400 hover:text-amber-500 transition-colors"
                        title="Grant admin"
                      >
                        <UserIcon className="inline w-3.5 h-3.5" /> Grant admin
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {filteredUsers.length === 0 && (
          <div className="text-center py-12 text-bark-300">No accounts match these filters.</div>
        )}
      </div>

      {confirm && (
        <Dialog open dismissible={!loading} onClose={() => setConfirm(null)}
          title={ACTION_CONFIG[confirm.action].label}
          actions={<>
            <Button disabled={!!loading} onClick={() => setConfirm(null)}>Cancel</Button>
            <Button variant="primary" disabled={!!loading} onClick={() => applyAction(confirm)}>
              {loading ? 'Saving…' : confirm.action === 'save_moderators' ? 'Save communities' : 'Confirm'}
            </Button>
          </>}>
          <p className="font-semibold break-words">{confirm.email}</p>
          <p className="mt-1 text-sm">{ACTION_CONFIG[confirm.action].description}</p>
          {confirm.action === 'save_moderators' && (
            <fieldset disabled={!!loading} className="mt-4 grid gap-2">
              <legend className="sr-only">Moderator communities</legend>
              <p>Moderators can review, publish and crawl listings in the selected areas. Only global admins manage accounts, permissions and site-wide settings.</p>
              {communities.filter(slug => !users.find(u => u.id === confirm.userId)?.assignments.some(
                a => a.role !== 'MODERATOR' && a.communitySlug === slug
              )).map(slug => (
                <Checkbox key={slug} label={areaName(slug)} checked={selected.includes(slug)}
                  onChange={() => setSelected(prev => prev.includes(slug) ? prev.filter(s => s !== slug) : [...prev, slug])} />
              ))}
              {!communities.length && <p>No communities available yet.</p>}
              <p className="text-sm font-medium">{selected.length ? `Selected communities · ${selected.map(areaName).join(', ')}` : 'No moderator access'}</p>
            </fieldset>
          )}
          {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
        </Dialog>
      )}
    </>
  );
}
