'use client';

import { MapPin, LocateFixed, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { defaultRadius, zipPoint, type Nearby } from '@/lib/geo/nearby';

// Transfer a home-page search during client navigation without putting a
// location into the URL, analytics, cross-tab storage or browser history.
let pending: { near?: Nearby; path: string; expires: number } | undefined;
export function carryNearby(path: string, near?: Nearby) {
  pending = { path, near, expires: Date.now() + 15000 };
  const entry = pending;
  setTimeout(() => { if (pending === entry) pending = undefined; }, 15000);
}

export function useNearby() {
  const [near, setNear] = useState<Nearby>();
  useEffect(() => {
    const entry = pending;
    pending = undefined;
    if (entry && entry.path === location.pathname + location.search && Date.now() < entry.expires) {
      setNear(entry.near);
    }
  }, []);
  return [near, setNear] as const;
}

export function NearbyFilter({ near, change, unknown, ready }: {
  near?: Nearby;
  change: (value?: Nearby) => void;
  unknown: number;
  ready: boolean;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [zip, setZip] = useState('');
  const [miles, setMiles] = useState(defaultRadius);
  const [error, setError] = useState('');
  const [locating, setLocating] = useState(false);
  const request = useRef(0);
  useEffect(() => () => { request.current++; }, []);

  function close() {
    request.current++;
    setOpen(false);
    setLocating(false);
    setError('');
    setZip('');
  }
  function apply(value?: Nearby) {
    close();
    change(value);
  }
  function locate() {
    const token = ++request.current;
    setError('');
    setLocating(true);
    const fail = () => {
      if (token !== request.current) return;
      setLocating(false);
      setError('Couldn’t get your location. Try a Colorado ZIP code.');
    };
    try {
      navigator.geolocation.getCurrentPosition(({ coords }) => {
        if (token !== request.current) return;
        apply({ origin: [coords.latitude, coords.longitude], miles });
      }, fail, { timeout: 10000, maximumAge: 60000 });
    } catch { fail(); }
  }

  return <div className="my-2 text-sm">
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" disabled={!ready} aria-expanded={open} aria-controls={id}
        className={'filter-chip min-h-11 gap-1.5 ' + (near ? 'filter-chip-active' : 'filter-chip-inactive')}
        onClick={() => {
          if (open) return close();
          setZip(near?.zip ?? '');
          setMiles(near?.miles ?? defaultRadius);
          setOpen(true);
        }}>
        <MapPin size={16} aria-hidden />
        {near ? 'Within ' + near.miles + ' mi of ' + (near.zip || 'my location') : 'Near me'}
      </button>
      {near && <button type="button" className="inline-flex min-h-11 items-center gap-1 underline"
        onClick={() => apply()}><X size={16} aria-hidden />Clear distance</button>}
    </div>
    <div id={id} hidden={!open}>
      {open && <form className="glass-panel mt-2 space-y-3 p-4" autoComplete="off"
        onKeyDown={e => { if (e.key === 'Escape') close(); }}
        onSubmit={e => {
          e.preventDefault();
          if (locating) return;
          if (!zip.trim() && near && !near.zip) return apply({ ...near, miles });
          const origin = zipPoint(zip.trim());
          if (!origin) return setError('Enter a five-digit Colorado ZIP code. Some PO Box ZIPs have no mapped area.');
          apply({ origin, zip: zip.trim(), miles });
        }}>
        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-0 flex-1 basis-32 font-semibold">Colorado ZIP
            <input type="text" inputMode="numeric" autoComplete="off" placeholder="80206" disabled={locating}
              value={zip} onChange={e => { setZip(e.target.value); setError(''); }}
              className="input-field mt-1 h-11 w-full text-base" />
          </label>
          <label className="min-w-0 flex-1 basis-32 font-semibold">Distance
            <select aria-label="Distance" value={miles} disabled={locating} onChange={e => setMiles(Number(e.target.value))}
              className="input-field mt-1 h-11 w-full text-base">
              {[2,5,10,15,25,50,100].map(n => <option value={n} key={n}>{n} miles</option>)}
            </select>
          </label>
          <button className="btn-primary min-h-11" disabled={locating}>Apply distance</button>
          <button type="button" className="btn-secondary min-h-11 gap-1.5" onClick={locate} disabled={locating}>
            <LocateFixed size={16} aria-hidden />{locating ? 'Locating…' : 'Use my location'}
          </button>
          <button type="button" className="min-h-11 underline" onClick={close}>Cancel</button>
        </div>
        {error && <p role="alert" className="font-semibold">{error}</p>}
        <p>Choose a ZIP or share your current location once. CampFit calculates distances on this device. Your other filters still apply.</p>
      </form>}
    </div>
    {near && <p role="status" className="mt-1 text-bark-500 dark:text-cream-300">
      Straight-line estimates from {near.zip ? 'the ZIP area center' : 'your location'}. Check the drive with the provider.
      {unknown > 0 && ' ' + unknown + (unknown === 1 ? ' camp hidden because its location is unknown.' : ' camps hidden because their locations are unknown.')}
    </p>}
  </div>;
}
