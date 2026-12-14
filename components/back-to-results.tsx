'use client';

import { useEffect, useState } from 'react';
import { resumeAreaList } from '@/lib/use-list-history';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { routes } from '@/lib/routes';

function previousList(area: string) {
  const nav = window.navigation;
  if (!nav?.currentEntry) return;
  const previous = nav.entries()[nav.currentEntry.index - 1]?.url;
  if (!previous) return;
  const url = new URL(previous);
  if (url.origin !== location.origin) return;
  if (url.pathname === routes.community(area) || url.pathname === routes.communityCalendar(area) ||
      url.pathname === '/c/colorado' || url.pathname === '/c/colorado/calendar')
    return url.pathname;
}

export function BackToResults({ area }: { area: string }) {
  const [path, setPath] = useState(routes.community(area));
  useEffect(() => setPath(previousList(area) ?? routes.community(area)), [area]);
  return (
    <Link
      href={path}
      onNavigate={(event) => {
        if (previousList(area) !== path) return resumeAreaList(path);
        event.preventDefault();
        history.back();
      }}
      className="inline-flex items-center gap-1.5 text-sm text-bark-300 hover:text-pine-500 transition-colors mb-4"
    >
      <ArrowLeft className="w-4 h-4" />
      {path.endsWith('/calendar') ? 'Back to calendar' : 'Back to camps'}
    </Link>
  );
}
