import type { Camp } from '@/lib/types';

// Keep the program as the link or heading, even when several providers
// use the same generic name.
export function ProviderName({ camp }: { camp: Pick<Camp, 'organizationName' | 'name'> }) {
  const name = camp.organizationName?.trim();
  if (!name || camp.name.toLowerCase().includes(name.toLowerCase())) return null;
  return <p className="text-sm font-semibold wrap-anywhere text-pine-700 dark:text-pine-200">{name}</p>;
}
