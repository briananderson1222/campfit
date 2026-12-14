'use client';

import { useState, useEffect } from 'react';
import { areas } from '@/lib/communities';
import { requestedPlaces, placesPath, type Places } from '@/lib/places';
import type { CampFilters } from '@/lib/types';

const key = 'campfit:places:v1';
const areaLabel = (slug: string) =>
  slug === 'denver' ? 'Denver metro' : (areas.find((a) => a.slug === slug)?.name ?? slug) + ' area';

export function PlacesPicker({
  cities,
  filters,
  onChange,
  ready,
}: {
  cities: string[];
  filters: CampFilters;
  onChange: (filters: CampFilters) => void;
  ready: boolean;
}) {
  const [saved, setSaved] = useState<Places>();
  const [message, setMessage] = useState('');
  useEffect(() => {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return;
      const data = JSON.parse(raw);
      const valid = requestedPlaces({ city: data.cities, area: data.areas }, cities);
      if (valid && (valid.areas || valid.cities)) setSaved(valid);
      else setMessage('Saved places have changed. Choose your areas again.');
    } catch {
      /* Optional on shared or restricted devices. */
    }
  }, [cities]);

  const active = filters.cities || filters.areas;
  const same = saved && placesPath(filters) === placesPath(saved);
  function save(places?: Places) {
    try {
      if (places) localStorage.setItem(key, JSON.stringify(places));
      else localStorage.removeItem(key);
      setSaved(places);
      setMessage(places ? 'Places saved on this device.' : 'Places removed from this device.');
    } catch {
      setMessage('Your browser could not save these places.');
    }
  }
  function apply(places: Places) {
    setMessage('');
    onChange({ ...filters, cities: places.cities, areas: places.areas, city: undefined, neighborhood: undefined });
  }
  function toggle(field: keyof Places, value: string) {
    const selected = new Set(filters[field]);
    if (selected.has(value)) selected.delete(value);
    else selected.add(value);
    const options = field === 'cities' ? cities : areas.map((area) => area.slug);
    apply({
      cities: filters.cities,
      areas: filters.areas,
      [field]: selected.size ? options.filter((name) => selected.has(name)) : undefined,
    });
  }
  const formats = [
    ['SUMMER_DAY', 'Day camps'],
    ['SLEEPAWAY', 'Overnight'],
  ] as const;
  return (
    <fieldset className="glass-panel my-5 p-4 sm:p-5 space-y-3" disabled={!ready}>
      <div className="flex flex-wrap justify-between items-center gap-2">
        <h2 className="font-display font-bold text-lg">
          {filters.campType === 'SUMMER_DAY'
            ? 'Where can you do daily drop-off?'
            : filters.campType === 'SLEEPAWAY'
              ? 'Where would you travel for camp?'
              : 'Where could camp work?'}
        </h2>
        <div className="flex flex-wrap gap-2">
          {formats.map(([type, label]) => (
            <button
              type="button"
              key={type}
              aria-pressed={filters.campType === type}
              className={
                'filter-chip min-h-11 ' +
                (filters.campType === type ? 'filter-chip-active' : 'filter-chip-inactive')
              }
              onClick={() => onChange({ ...filters, campType: filters.campType === type ? undefined : type })}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <p className="text-sm">
        Choose any combination. Camps in any selected city or area appear once. Check the drop-off address with the
        provider.
      </p>
      <div className="flex flex-wrap gap-2">
        {(['cities', 'areas'] as const).map((field) => {
          const names = field === 'cities' ? cities : areas.map((area) => area.slug);
          const label = field === 'cities' ? 'Add city' : 'Add area';
          return (
            <select
              key={field}
              aria-label={label}
              value=""
              className="input-field min-h-11 w-auto max-w-full flex-1 min-w-36"
              onChange={(event) => toggle(field, event.target.value)}
            >
              <option value="" disabled>
                {label}
              </option>
              {names.map((name) => (
                <option key={name} value={name} disabled={filters[field]?.includes(name)}>
                  {field === 'cities' ? name : areaLabel(name)}
                </option>
              ))}
            </select>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
        {(['areas', 'cities'] as const).map((field) =>
          filters[field]?.map((value) => {
            const label = field === 'cities' ? value : areaLabel(value);
            return (
              <button
                key={field + value}
                className="filter-chip filter-chip-active min-h-11"
                onClick={() => toggle(field, value)}
                aria-label={'Remove ' + label}
              >
                {label} ×
              </button>
            );
          }),
        )}
        {active ? (
          <button className="underline min-h-11" onClick={() => apply({})}>
            All Colorado
          </button>
        ) : (
          <strong>All Colorado</strong>
        )}
        {active && !same && (
          <button
            className="underline min-h-11"
            onClick={() => save({ cities: filters.cities, areas: filters.areas })}
          >
            {saved ? 'Replace my areas' : 'Remember on this device'}
          </button>
        )}
        {saved && !same && (
          <button className="btn-secondary" onClick={() => apply(saved)}>
            Use my areas
          </button>
        )}
        {saved && (
          <button className="underline min-h-11" onClick={() => save()}>
            Forget my areas
          </button>
        )}
      </div>
      <span role="status" className="text-sm">
        {message}
      </span>
    </fieldset>
  );
}
