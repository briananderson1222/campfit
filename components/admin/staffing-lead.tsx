'use client';

import { BadgeCheck, ExternalLink, Loader2, Mail, Phone, Plus, ShieldCheck, UserCheck } from 'lucide-react';
import { sameStaffName } from '@/lib/staff-name';
import type { StaffingLead } from '@/lib/staffing';

const ISSUE: Record<Exclude<StaffingLead['status'], 'ok'>, string> = {
  website: 'Website differs from this camp',
  source: 'Source is not https on the camp site',
  date: 'Checked date is invalid',
  stale: 'Checked over a year ago',
};

/**
 * The reviewed staffing record for this camp. The director is only a lead:
 * a person is created when a reviewer clicks Add, and not when one with the
 * same name is already on this camp.
 */
export function StaffingLeadCard({
  lead,
  people,
  busy,
  onAdd,
}: {
  lead: StaffingLead;
  people: Array<{ fullName?: string }>;
  busy: string | null;
  onAdd: (body: Record<string, unknown>) => void;
}) {
  const ok = lead.status === 'ok';
  const onStaff = people.some(person => sameStaffName(person.fullName, lead.director));
  const line = 'flex items-start gap-2 text-xs text-bark-500';
  return (
    <div data-testid="staffing-lead" className="space-y-1.5 rounded-lg border border-dashed border-pine-300 px-3 py-2 text-sm text-bark-600">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">Reviewed staffing</span>
        {lead.status === 'ok'
          ? <span className="rounded-full bg-pine-100 px-2 py-0.5 text-xs text-pine-700">Source checked</span>
          : <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800">Hidden · {ISSUE[lead.status]}</span>}
      </div>
      {lead.director && (
        <div className="flex flex-wrap items-center gap-2">
          <UserCheck className="h-4 w-4 text-pine-500" aria-hidden />
          <span className="font-medium">{lead.director}</span>
          <span className="text-xs text-bark-400">· Director · admin only</span>
          {onStaff ? (
            <span className="rounded-full bg-cream-200 px-2 py-0.5 text-xs text-bark-500">On staff</span>
          ) : ok && (
            <button
              type="button"
              disabled={busy !== null}
              className="btn-secondary gap-1 text-xs"
              onClick={() => onAdd({
                action: 'confirm_director',
                fullName: lead.director,
                sourceUrl: lead.source,
                excerpt: lead.excerpt,
              })}
            >
              {busy === 'staffing' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
              Add to staff
            </button>
          )}
        </div>
      )}
      {lead.phone && <div className={line}><Phone className="h-3.5 w-3.5" aria-hidden />{lead.phone}</div>}
      {lead.email && <div className={line + ' break-all'}><Mail className="h-3.5 w-3.5" aria-hidden />{lead.email}</div>}
      {lead.ratio && <div className={line}><ShieldCheck className="h-3.5 w-3.5" aria-hidden />{lead.ratio}</div>}
      {lead.qualifications && <div className={line}><BadgeCheck className="h-3.5 w-3.5" aria-hidden />{lead.qualifications}</div>}
      <a href={lead.source} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-bark-400 underline [overflow-wrap:anywhere]">
        <ExternalLink className="h-3 w-3" aria-hidden /> Source · checked {lead.checkedOn}
      </a>
    </div>
  );
}
