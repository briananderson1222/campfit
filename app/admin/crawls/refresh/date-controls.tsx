'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';

type Props = {
  id: string;
  token: string;
  revisit: string | null;
  booking: string | null;
  options: string[];
  choices: string[];
  published: boolean;
  review: 'checked' | 'open' | null;
  admin: boolean;
};
export function DateControls({
  id,
  token,
  revisit,
  booking,
  options,
  published,
  admin,
  review,
  choices,
}: Props) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [message, setMessage] = useState('');
  const [day, setDay] = useState(revisit ?? '');
  const [page, setPage] = useState('');
  function save(action: string, value: string | null) {
    setMessage('');
    start(async () => {
      try {
        const res = await fetch('/api/admin/date-watch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id, token, action, value }),
        });
        const result = await res.json();
        if (!res.ok || !result.ok) {
          setMessage(result.error ?? 'Could not save. Refresh and try again.');
          return;
        }
        setMessage('Saved');
        router.refresh();
      } catch {
        setMessage('Could not confirm the change. Refresh to check.');
      }
    });
  }
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-3">
      {choices.map((url) => (
        <button
          key={url}
          type="button"
          className="btn-secondary min-h-11 max-w-full whitespace-normal wrap-anywhere"
          onClick={() => {
            if (
              window.confirm(
                'Have you checked that this is the same program and venue? Replace the public link and use this page for future checks?\n\n' +
                  url,
              )
            )
              save('replace', url);
          }}
        >
          Use {new URL(url).pathname} as provider page
        </button>
      ))}
      {review && (
        <button
          type="button"
          className="btn-secondary min-h-11"
          onClick={() => save('review', review === 'checked' ? 'undo' : 'no-dates')}
        >
          {review === 'checked' ? 'Undo page check' : 'I checked the page · No session dates found'}
        </button>
      )}
      {!published && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-0">
            Schedule release
            <input
              className="input-field block mt-1 min-h-11 max-w-full"
              type="date"
              value={day}
              onChange={(e) => setDay(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="btn-secondary min-h-11"
            disabled={!day || day === revisit}
            onClick={() => save('revisit', day)}
          >
            Set recheck
          </button>
          {revisit && (
            <button type="button" className="underline min-h-11" onClick={() => save('revisit', null)}>
              Clear date
            </button>
          )}
        </div>
      )}
      {admin && !published && (booking || options.length > 0) && (
        <div className="space-y-2">
          {booking ? (
            <>
              <p>Approved booking page · {booking}</p>
              <button type="button" className="btn-secondary" onClick={() => save('booking', null)}>
                Stop automatic additions
              </button>
            </>
          ) : (
            <>
              <p>
                Approve only this program’s official booking page. Matching future sessions can then publish
                automatically.
              </p>
              {options.map((url) => (
                <label key={url} className="block py-2">
                  <input
                    type="radio"
                    name={'booking-' + id}
                    checked={page === url}
                    onChange={() => setPage(url)}
                  />{' '}
                  {url}
                </label>
              ))}
              <button
                type="button"
                className="btn-secondary"
                disabled={!page}
                onClick={() => save('booking', page)}
              >
                Approve booking page
              </button>
            </>
          )}
        </div>
      )}
      {admin && published && (
        <button
          type="button"
          className="btn-secondary"
          onClick={() => {
            if (window.confirm('Archive the sessions added by this check and stop automatic additions?'))
              save('undo', null);
          }}
        >
          Undo automatic additions
        </button>
      )}
      <span role="status">{busy ? 'Saving…' : message}</span>
    </fieldset>
  );
}
