'use client';

import { useState } from 'react';
import { FileText, Link2, Loader2, Plus, X } from 'lucide-react';
import { useAdminSave } from '@/components/admin/use-admin-save';
import { safeExternalHref } from '@/lib/admin/safe-url';
import { MAX_MORE_PAGES, morePagesInput } from '@/lib/admin/more-pages-input';

/**
 * The camp's further source pages: a dates page, a rates page, a price grid.
 * A crawl reads them together with the main page, and each suggested value
 * names the page it was read from.
 */
export function MorePages({ campId, mainPage, pages }: { campId: string; mainPage: string | null; pages: string[] }) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');
  const { saving, error, setError, saveJson } = useAdminSave();

  async function save(next: string[]) {
    const cleaned = morePagesInput(next, mainPage);
    if (!cleaned) return setError(`Enter one full http or https address. A camp has up to ${MAX_MORE_PAGES} more pages, none of them its main page.`);
    if (await saveJson(`/api/admin/camps/${campId}`, { morePages: cleaned, mainPage })) {
      setDraft('');
      setAdding(false);
    }
  }

  return (
    <div className="space-y-1.5">
      {pages.length > 0 && (
        <ul className="space-y-1">
          {pages.map((page) => {
            const href = safeExternalHref(page);
            const Icon = /\.pdf(?:$|[?#])/i.test(page) ? FileText : Link2;
            return (
              <li key={page} className="flex items-center gap-2">
                <Icon className="size-3.5 shrink-0 text-bark-300" aria-hidden />
                {href ? (
                  <a href={href} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 underline text-pine-700 [overflow-wrap:anywhere]">{page} ↗</a>
                ) : (
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{page}</span>
                )}
                <button type="button" aria-label={`Remove page ${page}`} disabled={saving} onClick={() => save(pages.filter((other) => other !== page))}
                  className="grid size-9 shrink-0 place-items-center rounded text-bark-300 hover:bg-cream-100 disabled:opacity-40">
                  <X className="size-3.5" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {adding ? (
        <div className="flex flex-wrap items-center gap-1">
          <input
            aria-label="Another page for this camp"
            autoFocus
            type="url"
            placeholder="https://… dates, rates or a PDF"
            value={draft}
            disabled={saving}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') save([...pages, draft]); if (event.key === 'Escape') { setAdding(false); setError(''); } }}
            className="input-field min-h-11 min-w-0 flex-1 px-2 py-1 text-base"
          />
          <button type="button" disabled={saving || !draft.trim()} onClick={() => save([...pages, draft])} className="btn-secondary min-h-11 px-3 text-sm">
            {saving ? <Loader2 className="size-3.5 animate-spin" /> : 'Add'}
          </button>
          <button type="button" aria-label="Cancel" disabled={saving} onClick={() => { setAdding(false); setError(''); }}
            className="grid size-11 place-items-center rounded text-bark-300 hover:bg-cream-100">
            <X className="size-3.5" />
          </button>
        </div>
      ) : pages.length < MAX_MORE_PAGES && mainPage ? (
        <button type="button" onClick={() => setAdding(true)} className="btn-secondary min-h-11 gap-1.5 px-3 text-sm">
          <Plus className="size-3.5" /> Add a page
        </button>
      ) : null}
      {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
    </div>
  );
}
