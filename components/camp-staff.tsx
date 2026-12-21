import { BadgeCheck, ExternalLink, Mail, Phone, ShieldCheck, Users } from 'lucide-react';
import type { FamilyStaffing } from '@/lib/staffing';

function checkedLabel(day: string) {
  return new Date(day + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

/**
 * Camp staff, as the camp reports it on its own site: the program's phone line
 * or inbox, staff ratios and qualifications. Takes only the family view, which
 * carries no one's name.
 */
export function CampStaff({ staffing }: { staffing: FamilyStaffing | null }) {
  if (!staffing) return null;
  const { phone, email, ratio, qualifications, source, checkedOn } = staffing;
  const host = new URL(source).hostname.replace(/^www\./, '');
  const row = 'flex items-start gap-2.5 text-sm text-bark-600 dark:text-cream-200';
  return (
    <details className="glass-panel group p-5 animate-fade-up stagger-2" data-testid="camp-staff">
      <summary className="flex cursor-pointer list-none items-center gap-2 font-display text-lg font-bold text-bark-700 dark:text-cream-100">
        <Users className="h-5 w-5 text-pine-400" aria-hidden />
        Camp staff
        <span className="ml-auto text-xs font-normal text-bark-400 dark:text-cream-400 group-open:hidden">Show</span>
      </summary>
      <div className="mt-4 space-y-3">
        {ratio && (
          <p className={row}>
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-pine-400" aria-hidden />
            <span><span className="font-semibold">Staff ratio</span> · {ratio}</span>
          </p>
        )}
        {qualifications && (
          <p className={row}>
            <BadgeCheck className="mt-0.5 h-4 w-4 shrink-0 text-pine-400" aria-hidden />
            <span><span className="font-semibold">Qualifications</span> · {qualifications}</span>
          </p>
        )}
        {phone && (
          <a className={row + ' hover:text-pine-600'} href={'tel:' + phone.replace(/[^\d+]/g, '')}>
            <Phone className="mt-0.5 h-4 w-4 shrink-0 text-pine-400" aria-hidden />
            <span><span className="sr-only">Program phone </span>{phone}</span>
          </a>
        )}
        {email && (
          <a className={row + ' break-all hover:text-pine-600'} href={'mailto:' + email}>
            <Mail className="mt-0.5 h-4 w-4 shrink-0 text-pine-400" aria-hidden />
            <span><span className="sr-only">Program email </span>{email}</span>
          </a>
        )}
        <p className="border-t border-cream-300/60 pt-3 text-xs text-bark-400 dark:text-cream-400">
          Reported by the camp ·{' '}
          <a href={source} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline">
            {host} <ExternalLink className="h-3 w-3" aria-hidden />
          </a>
          {' '}· checked {checkedLabel(checkedOn)}
        </p>
      </div>
    </details>
  );
}
