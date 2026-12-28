import { incompleteScheduleStatus, schedulePending } from '@/lib/ingestion/schedule-response';
import { changedFormat, changedRoute } from '@/lib/ingestion/schedule-route';

export function scheduleIssue(error: string) {
  const status = incompleteScheduleStatus(error);
  if (status !== undefined)
    return {
      title: 'Can you open the full schedule?',
      label: status === 206 ? 'Partial response' : 'Empty response',
      detail: `The provider returned ${status === 206 ? 'only part of the page' : 'no page content'} (HTTP ${status}). Retry the date check or open the provider page.`,
    };
  if (error === schedulePending)
    return {
      title: 'Is the schedule available now?',
      label: 'Page not ready',
      detail:
        'The provider accepted the request but returned no completed schedule. Try again later. No dates were compared.',
    };
  if (error === changedFormat)
    return {
      title: 'Can you open the schedule?',
      label: 'Document unreadable',
      detail:
        'The page or file failed validation before any dates were compared. Retry the date check or inspect the provider link.',
    };
  if (error === changedRoute)
    return {
      title: 'Where is the schedule now?',
      label: 'Schedule link moved',
      detail:
        'The redirect differed from the reviewed path. Retry the date check or confirm the new program and location before editing the link.',
    };
  const counts = /^traverse-recrawl:program-mismatch: sessions (\d+)\/(\d+)\/(\d+)\/(\d+)$/.exec(error);
  if (!counts) return;
  const [, same, added, missing, changed] = counts;
  return {
    title: 'Which sessions changed?',
    label: 'Schedule differs',
    detail:
      [same + ' matched', added + ' provider only', missing + ' listing only', changed + ' changed'].join(
        ' · ',
      ) + '. Check both schedules before editing. A renamed session can appear on both sides.',
  };
}

// Historical errors can contain arbitrary source text. Only expose known
// evidence patterns here. Never infer that a camp closed or a field is wrong.
export function programMatchIssue(error: string, heading?: string) {
  const detail = error.replace(
    /^(?:lookout-(?:baseline|check:forage):)?traverse-recrawl:ambiguous-multi-item:\s*/i,
    '',
  );
  if (detail.startsWith('Conflicting locations for one listing.'))
    return { label: 'Location conflict', detail: 'Check the campus for each program before matching it to a listing.' };
  const counts = /^page has (\d+) items and (\d+) name-matched\b/i.exec(detail);
  if (counts) {
    const [, items, matches] = counts;
    if (matches === '0')
      return {
        label: 'No name match',
        detail:
          items === '1'
            ? 'The program name differs from this listing.'
            : `None of the ${items} results matched this camp’s name. If the provider uses another heading, save it under Details changed.`,
      };
    if (Number(matches) > 1)
      return {
        label: 'Multiple matches',
        detail: `${matches} of ${items} results matched this name. Check the location and ages.`,
      };
    return { label: 'Mixed programs', detail: 'The name matched, but the result combined programs.' };
  }
  if (/^Expected one separate program headed\b/i.test(detail))
    return {
      label: 'Heading not found',
      detail: 'The saved page heading didn’t match exactly one program. Compare it with the provider’s page.',
    };
  const mixed = /^The crawler combined (\d+) programs\./i.exec(detail);
  if (mixed)
    return { label: 'Mixed programs', detail: `The crawler combined ${mixed[1]} programs in one result.` };
  if (/^Could not pair every program heading with a single age range/i.test(detail))
    return { label: 'Age range unclear', detail: 'The page didn’t link each age range to one program.' };
  if (/^The crawler left some fields without a program or row number|^missing row number/i.test(detail))
    return {
      label: 'Unassigned fields',
      detail: 'Some details couldn’t be tied to one program. The log doesn’t identify which fields.',
    };
  if (/^Check this program’s heading, venue, dates, ages and weekly rate/i.test(detail))
    return { label: 'Program unclear', detail: 'Check the venue, dates, ages and weekly price together.' };
  if (/^Missing program name\./i.test(detail))
    return { label: 'Missing name', detail: 'Check the program heading before creating a listing.' };
  if (/^Not a program heading\./i.test(detail))
    return { label: 'Unusable heading', detail: 'Check whether the heading is a payment option or an instruction.' };
  if (/^Listing inactive or source differs\./i.test(detail))
    return { label: 'Listing conflict', detail: 'Check the existing listing’s source and archive status before retrying.' };
  if (/^Missing name or conflicting listing/i.test(detail))
    return { label: 'Name conflict', detail: 'The name was missing or conflicted with another listing.' };
  return {
    label: 'Program unclear',
    detail: heading
      ? `Couldn’t isolate “${heading}” on this page.`
      : 'Couldn’t tell which details belong to this program.',
  };
}

export function priorHeadingIssue(heading: string | null | undefined, year: number) {
  if (!heading || !/^20\d{2}$/.test(heading) || Number(heading) >= year) return;
  return {
    label: `${heading} schedule`,
    title: `Has the provider posted ${year} dates?`,
    detail: `The page heading says ${heading}. Look for a separate ${year} page or set a reminder to check again.`,
  };
}
