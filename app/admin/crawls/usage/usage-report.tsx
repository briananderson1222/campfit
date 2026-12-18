import Link from 'next/link';
import type { ReactNode } from 'react';
import type { UsageSummary } from '@/lib/admin/model-usage';

const n = (value: number) => value.toLocaleString('en-US');
const day = (iso: string) =>
  new Date(iso.length === 10 ? iso + 'T12:00:00Z' : iso).toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', timeZone: iso.length === 10 ? 'UTC' : 'America/Denver',
  });
const time = (iso: string) =>
  new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Denver' });
/** Input tokens are shown only for the reads that recorded them. */
const input = (row: { input: number; inputReads: number; reads: number }) =>
  !row.inputReads ? '—' : n(row.input) + (row.inputReads < row.reads ? ` (${row.inputReads} of ${row.reads} reads)` : '');
const share = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) + '%' : '—');

function Table({ label, head, children }: { label: string; head: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm" aria-label={label}>
        <thead>
          <tr className="border-b border-current/15 text-left text-xs font-semibold uppercase tracking-wide text-bark-400">
            {head.map((title, i) => <th key={title} scope="col" className={'px-2 py-2' + (i ? ' text-right' : '')}>{title}</th>)}
          </tr>
        </thead>
        <tbody className="tabular-nums [&_td]:px-2 [&_td]:py-2 [&_td:not(:first-child)]:text-right [&_tr]:border-b [&_tr]:border-current/10">
          {children}
        </tbody>
      </table>
    </div>
  );
}

function Panel({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <section className="glass-panel min-w-0 p-4 sm:p-5">
      <h2 className="font-display text-lg font-bold text-bark-700">{title}</h2>
      <p className="mb-3 mt-0.5 max-w-2xl text-sm text-bark-700">{note}</p>
      {children}
    </section>
  );
}

function Totals({ usage }: { usage: UsageSummary }) {
  const { total, month, usual } = usage;
  const facts: [string, string, string][] = [
    ['Answer tokens, 30 days', n(total.output), `${n(total.calls)} model calls over ${n(total.reads)} reads`],
    ['Typical read', n(usual), 'Median answer tokens for one listing'],
    ['Reads cut off', share(total.cutReads, total.reads), `${n(total.cutReads)} of ${n(total.reads)} hit their answer limit`],
    [`${day(month.label + '-15').split(' ')[0]} so far`, n(month.output), `About ${n(month.projectedOutput)} by month end at the pace of the last ${month.measuredDays} ${month.measuredDays === 1 ? 'day' : 'days'}`],
  ];
  return (
    <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {facts.map(([label, value, detail]) => (
        <div key={label} className="glass-panel min-w-0 px-4 py-3">
          <dt className="text-xs font-semibold text-bark-400">{label}</dt>
          <dd className="font-display text-2xl font-extrabold tabular-nums text-bark-700">{value}</dd>
          <dd className="text-xs text-bark-700">{detail}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The usage report itself, without the page frame, so it can be rendered in a test. */
export function UsageReport({ usage }: { usage: UsageSummary }) {
  return (
    <>
      {usage.total.reads === 0 ? (
        <p className="glass-panel p-5 text-sm">No measured model calls in the last 30 days.</p>
      ) : (
        <>
          <Totals usage={usage} />
          {usage.total.inputReads < usage.total.reads && (
            <p className="text-sm text-bark-700">
              Input tokens (the page text sent to the model) are recorded from {usage.total.inputReads ? 'recent reads' : 'the next read'} onward.
              Until every read has them, answer tokens are the complete figure and input is a partial one.
            </p>
          )}
          <Panel title="Unusual reads" note={`Reads that used at least three times the typical ${n(usage.usual)} answer tokens. A long program list is normal here. A short page is worth a look.`}>
            {usage.unusual.length === 0 ? <p className="text-sm">None in the last 30 days.</p> : (
              <Table label="Unusual reads" head={['Listing', 'When', 'Calls', 'Answer tokens', 'Limit', 'Result']}>
                {usage.unusual.map((read) => (
                  <tr key={read.run + read.campId}>
                    <td><Link className="font-semibold text-pine-700 underline" href={'/admin/camps/' + encodeURIComponent(read.campId)}>{read.name || 'Unnamed listing'}</Link></td>
                    <td><Link className="underline" href={'/admin/crawls?runId=' + encodeURIComponent(read.run)}>{time(read.started)}</Link></td>
                    <td>{n(read.calls)}</td>
                    <td>{n(read.output)}</td>
                    <td>{n(read.limit)}</td>
                    <td>{read.cutoffs ? 'Cut off' : read.status === 'error' ? 'Failed' : 'Complete'}</td>
                  </tr>
                ))}
              </Table>
            )}
          </Panel>
          <Panel title="By listing" note="The fifteen listings that used the most answer tokens. A failed read bought nothing, so its tokens count toward the reads that worked. The daily batch reads a page that keeps failing, or costs more than most, after the others.">
            <Table label="Usage by listing" head={['Listing', 'Reads', 'Worked', 'Answer tokens', 'Per useful read']}>
              {usage.listings.map((row) => (
                <tr key={row.campId}>
                  <td>
                    <Link className="font-semibold text-pine-700 underline" href={'/admin/camps/' + encodeURIComponent(row.campId)}>{row.name || 'Unnamed listing'}</Link>
                    <span className="block text-xs text-bark-500 wrap-anywhere">{row.site}</span>
                  </td>
                  <td>{n(row.reads)}</td>
                  <td>{n(row.worked)} of {n(row.reads)}</td>
                  <td>{n(row.output)}</td>
                  <td>{row.perUseful === null ? 'None worked' : n(row.perUseful)}</td>
                </tr>
              ))}
            </Table>
            <p className="mt-3 text-sm">
              <Link className="font-semibold text-pine-700 underline" href="/admin/crawls/refresh?view=batch">See the order of the next daily batch</Link>
            </p>
          </Panel>
          <Panel title="By day" note="Mountain time. The daily batch and any manual recrawls together.">
            <Table label="Usage by day" head={['Day', 'Reads', 'Calls', 'Answer tokens', 'Input tokens', 'Cut off']}>
              {usage.days.map((row) => (
                <tr key={row.day}><td>{day(row.day)}</td><td>{n(row.reads)}</td><td>{n(row.calls)}</td><td>{n(row.output)}</td><td>{input(row)}</td><td>{share(row.cutReads, row.reads)}</td></tr>
              ))}
            </Table>
          </Panel>
          <Panel title="By provider site" note="The twelve sites that used the most answer tokens. Per read is the average for one listing on that site.">
            <Table label="Usage by provider site" head={['Site', 'Reads', 'Answer tokens', 'Per read', 'Cut off', 'Failed']}>
              {usage.sites.map((row) => (
                <tr key={row.site}><td className="wrap-anywhere">{row.site}</td><td>{n(row.reads)}</td><td>{n(row.output)}</td><td>{n(row.perRead)}</td><td>{share(row.cutReads, row.reads)}</td><td>{share(row.failedReads, row.reads)}</td></tr>
              ))}
            </Table>
          </Panel>
          <Panel title="By crawl" note="The twelve most recent crawls that called the model.">
            <Table label="Usage by crawl" head={['Started', 'Reads', 'Calls', 'Answer tokens', 'Input tokens', 'Cut off']}>
              {usage.runs.map((row) => (
                <tr key={row.run}>
                  <td><Link className="underline" href={'/admin/crawls?runId=' + encodeURIComponent(row.run)}>{time(row.started)}</Link></td>
                  <td>{n(row.reads)}</td><td>{n(row.calls)}</td><td>{n(row.output)}</td><td>{input(row)}</td><td>{share(row.cutReads, row.reads)}</td>
                </tr>
              ))}
            </Table>
          </Panel>
        </>
      )}
    </>
  );
}
