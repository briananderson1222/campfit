import { AdminHeading } from '@/components/admin/workspace';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ExternalLink, Pencil, Phone, ScanSearch, ShieldCheck, UserCheck, Users } from 'lucide-react';
import { RecordList } from '@/components/admin/record-list';
import { requireAdminAccess } from '@/lib/admin/access';
import { getAdminPeople } from '@/lib/admin/person-repository';
import { safeExternalHref } from '@/lib/admin/safe-url';
import { reviewedDirectors } from '@/lib/admin/reviewed-directors';
import { staffLeads } from '@/lib/admin/staff-signals';
import type { StaffSignal } from '@/lib/ingestion/staff-signals';

export const dynamic = 'force-dynamic';

const SIGNAL: Record<StaffSignal, [string, typeof Users]> = {
  director: ['Named director', UserCheck],
  contact: ['Program contact', Phone],
  ratio: ['Staff ratio', Users],
  qualifications: ['Qualifications', ShieldCheck],
};

export default async function StaffPage() {
  const auth = await requireAdminAccess();
  if ('error' in auth) redirect('/admin');
  const [people, leads, directors] = await Promise.all([getAdminPeople(), staffLeads(), reviewedDirectors()]);
  const tool = 'inline-flex min-h-11 items-center gap-1 px-1 text-sm underline';

  return (
    <div>
      <AdminHeading
        title="Camp staff"
        description="Edit contacts and roles. Add staff from a camp or provider."
      />
      {directors.length > 0 && (
        <details className="glass-panel mb-4 px-4 sm:px-5">
          <summary className="cursor-pointer py-3 font-semibold">
            <UserCheck className="mx-1 inline" size={18} aria-hidden />
            Directors to review · {directors.length}
          </summary>
          <ul className="divide-y divide-current/15">
            {directors.map(d => (
              <li key={d.id}>
                <Link prefetch={false} className="flex min-h-11 flex-wrap items-center justify-between gap-x-2 py-2 text-sm wrap-anywhere"
                  href={'/admin/camps/' + encodeURIComponent(d.id) + '#camp-people'}>
                  <strong>{d.director}</strong><span className="underline">{d.name}</span>
                </Link>
              </li>
            ))}
          </ul>
        </details>
      )}
      {leads.length > 0 && (
        <details id="staff-leads" className="glass-panel mb-4 px-4 sm:px-5">
          <summary className="cursor-pointer py-3 font-semibold text-bark-700 dark:text-cream-100">
            <ScanSearch className="mx-1 inline" size={18} aria-hidden />
            Pages mentioning staff · {leads.length}
          </summary>
          <p className="text-sm">From page checks in the last 30 days. No AI. Read the page and add staff yourself.</p>
          <ul className="divide-y divide-current/15" aria-label="Pages mentioning staff">
            {leads.map((lead) => {
              const source = safeExternalHref(lead.url);
              const [first] = lead.camps;
              const more = lead.campCount - 1;
              return (
                <li key={lead.url} className="flex flex-wrap items-center justify-between gap-x-3 py-2">
                  <div className="min-w-0 flex-1 basis-60 py-1">
                    <strong className="wrap-anywhere">{first.name}</strong>
                    {more > 0 && <span className="text-sm"> +{more} {more === 1 ? 'listing' : 'listings'}</span>}
                    <ul className="mt-1 flex flex-wrap gap-1.5" aria-label="Signals">
                      {lead.signals.map((s) => {
                        const [label, Icon] = SIGNAL[s];
                        return (
                          <li key={s} className="inline-flex items-center gap-1 rounded-full bg-current/5 px-2 py-0.5 text-xs">
                            <Icon size={13} aria-hidden /> {label}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2">
                    {source && (
                      <a className={tool} href={source} target="_blank" rel="noreferrer">
                        Source {lead.checked} <ExternalLink size={14} aria-hidden />
                      </a>
                    )}
                    {lead.camps.map((camp) => (
                      <Link
                        key={camp.id}
                        prefetch={false}
                        className={tool}
                        href={'/admin/camps/' + encodeURIComponent(camp.id) + '#camp-people'}
                        aria-label={'Edit ' + camp.name}
                      >
                        <Pencil size={14} aria-hidden /> {lead.camps.length > 1 ? camp.name : 'Edit'}
                      </Link>
                    ))}
                  </div>
                </li>
              );
            })}
          </ul>
        </details>
      )}
      <RecordList
        label="Staff"
        placeholder="Search by name"
        empty="No staff yet. Add someone from a camp or provider."
        rows={people.map((person) => ({
          href: '/admin/staff/' + person.id,
          name: person.fullName,
          detail:
            person.campRoles +
            ' camp ' +
            (person.campRoles === 1 ? 'role' : 'roles') +
            ' · ' +
            person.providerRoles +
            ' provider ' +
            (person.providerRoles === 1 ? 'role' : 'roles'),
          status: (
            <span>
              {person.contactCount} contact{person.contactCount === 1 ? '' : 's'}
            </span>
          ),
        }))}
      />
    </div>
  );
}
