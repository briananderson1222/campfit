import { directory } from '@/lib/communities';
import type { Metadata } from 'next';

export function publicMetadata(path: string, title: string, description: string): Metadata {
  const url = directory.canonical(path);
  return {
    title, description,
    alternates: { canonical: url },
    openGraph: { title, description, url, type: 'website', siteName: directory.brand },
    twitter: { title, description, card: 'summary_large_image' },
  };
}
