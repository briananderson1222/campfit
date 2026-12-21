'use client';

import { useState } from 'react';
import { MapPin } from 'lucide-react';
import { areaName, listedArea, stateFor } from '@/lib/communities';
import type { listingGeography } from '@/lib/admin/metrics-repository';

type Rows = Awaited<ReturnType<typeof listingGeography>>;

export function ListingGeography({ rows }: { rows: Rows }) {
  const [dimension, setDimension] = useState('Community');
  const groups = new Map<string, { camps: number; saves: number }>();
  for (const row of rows) {
    const state = row.state || (listedArea(row.area) ? stateFor(row.area) : 'Unknown');
    const place = dimension === 'State' ? state : dimension === 'City' ? row.city + ', ' + state : areaName(row.area);
    const group = groups.get(place) ?? { camps: 0, saves: 0 };
    group.camps += row.camps;
    group.saves += row.saves;
    groups.set(place, group);
  }
  const ranked = [...groups].sort(([a,x],[b,y]) => y.saves - x.saves || y.camps - x.camps || a.localeCompare(b));
  return (
    <section id="places" className="glass-panel scroll-mt-24 p-5 space-y-3 text-sm" aria-labelledby="places-title">
      <div className="flex flex-wrap justify-between items-center gap-2">
        <h2 id="places-title" className="flex items-center gap-2 font-display font-bold text-lg"><MapPin aria-hidden size={18} />Camps and saves by location</h2>
        <div className="flex gap-1" role="group" aria-label="Group listings by">
          {['Community','State','City'].map(d => <button key={d} type="button" aria-pressed={d === dimension} onClick={() => setDimension(d)}
            className="min-h-10 px-3 rounded-full aria-pressed:bg-pine-700 aria-pressed:text-white">{d}</button>)}
        </div>
      </div>
      <p>Current public camps and saves still on family lists. City means the camp’s venue. Missing states use the directory state.</p>
      <div className="max-h-72 overflow-auto">
        <table className="w-full text-right tabular-nums">
          <thead className="sticky top-0 bg-cream-100 dark:bg-bark-800"><tr><th className="text-left p-2">{dimension}</th><th>Camps</th><th>Saves</th></tr></thead>
          <tbody>{ranked.map(([label, row]) => <tr key={label} className="border-b border-cream-300/50">
            <th scope="row" className="text-left font-medium p-2">{label}</th><td>{row.camps}</td><td>{row.saves}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </section>
  );
}
