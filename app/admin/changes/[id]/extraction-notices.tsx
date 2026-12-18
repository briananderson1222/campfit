import {
  conflictingValuesNotice,
  multiProgramNotice,
  populatedListNotice,
  refusedValuesNotice,
  storedConflictingValues,
  storedDroppedEntries,
  storedMultiProgram,
  storedRefusedValues,
  storedUnreadDates,
  storedExtractionIncompleteness,
  storedPopulatedListFields,
  storedWithheldListFields,
  withheldListNotice,
} from '@/lib/admin/proposal-extraction-status';

/**
 * What the review page must say about a proposal made from an extraction that
 * did not read the whole page: the run was incomplete, which list updates it
 * withheld, and which empty lists it filled (those may be missing entries).
 * Renders nothing for a complete run. No hooks, so it renders on the server
 * and in a static-markup test.
 */
export function ExtractionNotices({ rawExtraction }: { rawExtraction: Record<string, unknown> | null | undefined }) {
  const incomplete = storedExtractionIncompleteness(rawExtraction);
  const withheld = storedWithheldListFields(rawExtraction);
  const populated = storedPopulatedListFields(rawExtraction);
  const refused = storedRefusedValues(rawExtraction);
  const multiProgram = storedMultiProgram(rawExtraction);
  const dropped = storedDroppedEntries(rawExtraction);
  const conflicting = storedConflictingValues(rawExtraction);
  const unread = storedUnreadDates(rawExtraction);
  return (
    <>
      {unread.length > 0 && (
        <div role="status" data-testid="unread-dates-notice" className="mb-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p className="font-semibold">Dates on the page the crawler did not read</p>
          <p className="mt-0.5">
            The provider page mentions {unread.map((date) => `“${date}”`).join(', ')}. They sit in a part of the page the
            crawler leaves out, such as a banner, sidebar, form or list of links, so no session in this review comes from
            them. Open the provider page. If they are this camp’s sessions, add them under Edit sessions.
          </p>
        </div>
      )}
      {multiProgram && (
        <div role="status" data-testid="multi-program-notice" className="mb-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p className="font-semibold">Multi-program page</p>
          <p className="mt-0.5">{multiProgramNotice(multiProgram)}</p>
        </div>
      )}
      {dropped.length > 0 && (
        <div role="status" data-testid="dropped-entry-notices" className="mb-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p className="font-semibold">Entries left out of the proposed lists</p>
          <ul className="mt-0.5 space-y-1">
            {dropped.map((note, index) => <li key={`dropped-${index}`}>{note}</li>)}
          </ul>
        </div>
      )}
      {conflicting.length > 0 && (
        <div role="status" data-testid="conflicting-value-notices" className="mb-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p className="font-semibold">Conflicting values on the page</p>
          <ul className="mt-0.5 space-y-1">
            {conflicting.map((entry) => <li key={`conflict-${entry.field}`}>{conflictingValuesNotice(entry)}</li>)}
          </ul>
        </div>
      )}
      {refused.length > 0 && (
        <ul role="status" data-testid="refused-value-notices" className="mb-4 space-y-1 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {refused.map((entry) => <li key={`refused-${entry.field}`}>{refusedValuesNotice(entry)}</li>)}
        </ul>
      )}
      {incomplete && (
        <div role="status" className="mb-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p className="font-semibold">Incomplete extraction ({incomplete.reason})</p>
          <p className="mt-0.5">
            {incomplete.unreadRanges > 0
              ? `${incomplete.unreadRanges} text range(s) of the source page were not fully read. `
              : 'Part of the source page was not read. '}
            These changes cover only the text that was read. A value missing here is not evidence it was removed.
          </p>
        </div>
      )}
      {(withheld.length > 0 || populated.length > 0) && (
        <ul role="status" data-testid="list-update-notices" className="mb-4 space-y-1 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {withheld.map((field) => <li key={`withheld-${field}`}>{withheldListNotice(field)}</li>)}
          {populated.map((field) => <li key={`populated-${field}`}>{populatedListNotice(field)}</li>)}
        </ul>
      )}
    </>
  );
}
