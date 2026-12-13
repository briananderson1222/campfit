import type { Metadata } from 'next';

export function publicMetadata(path: string, title: string, description: string): Metadata {
  const url = new URL(path, 'https://camp.fit').href;
  return {
    title, description,
    alternates: { canonical: url },
    openGraph: { title, description, url, type: 'website', siteName: 'CampFit' },
    twitter: { title, description, card: 'summary_large_image' },
  };
}
