import { AdminHeading } from '@/components/admin/workspace';
import { redirect } from 'next/navigation';
import { RecordList } from '@/components/admin/record-list';
import { requireAdminAccess } from '@/lib/admin/access';
import { getAdminPeople } from '@/lib/admin/person-repository';

export const dynamic = 'force-dynamic';

export default async function AdminPeoplePage() {
  const auth = await requireAdminAccess();
  if ('error' in auth) redirect('/admin');
  const people = await getAdminPeople();

  return (
    <div>
      <AdminHeading
        title="Camp staff"
        description="Edit contacts and roles. Add staff from a camp or provider."
      />
      <RecordList
        label="Staff"
        placeholder="Search by name"
        empty="No staff yet. Add someone from a camp or provider."
        rows={people.map((person) => ({
          href: '/admin/people/' + person.id,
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
