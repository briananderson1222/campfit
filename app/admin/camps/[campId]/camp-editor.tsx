'use client';

import { safeExternalHref } from '@/lib/admin/safe-url';
import { CareHours } from './care-hours';
import { SeasonOption } from './season-option';
import { sessionAgesLabel } from '@/lib/session-ages';
import { MorePages } from './more-pages';
import { formatCampDate } from '@/lib/date-format';
import { useAdminSave } from '@/components/admin/use-admin-save';

import { useState, useEffect, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  Check, X, Pencil, Loader2, AlertCircle,
  Plus, Trash2,
  ShieldCheck, Building2, RefreshCw,
} from 'lucide-react';
import { SiteHints, type SiteHint } from '@/components/admin/site-hints';
import { RecordSection } from '@/components/admin/record-sections';
import { cn } from '@/lib/utils';
import type { CoverageResult } from '@/lib/admin/verification-authority';
import {
  CampFieldInput,
  CampFieldValue,
  formatGradeValue,
  normalizeEditableValue,
  parseGradeInput,
  parseEditableValue,
} from '@/components/admin/camp-field-controls';
import { FieldTimelineNote } from '@/components/admin/field-timeline';
import { communityTimeZone } from '@/lib/communities';
import type { FieldTimeline } from '@/lib/admin/field-metadata';

import { denverDate, type CampType, type FieldSource } from '@/lib/types';
import { registrationSeasonChoices, registrationSeasonLabel } from '@/lib/registration-season';

interface Camp {
  id: string; name: string; slug: string; communitySlug: string; archivedAt?: string | null;
  organizationName: string | null; providerId: string | null;
  description: string | null; notes: string | null;
  campType: string | null; category: string | null;
  campTypes: string[]; categories: string[];
  state: string | null; zip: string | null;
  websiteUrl: string | null;
  programHeading?: string | null;
  morePages?: string[] | null;
  applicationUrl?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  socialLinks?: Record<string, string> | null;
  interestingDetails: string | null; paymentTerms?: string | null; city: string | null; neighborhood: string | null;
  address: string | null; lunchIncluded: boolean | null;
  registrationOpenDate: string | null; registrationOpenTime: string | null; registrationCloseDate: string | null; registrationStatus: string | null;
  registrationSeason?: number | null;
  dataConfidence: string | null; lastVerifiedAt: string | null;
  fieldSources: Record<string, FieldSource> | null;
  fieldTimeline?: Record<string, FieldTimeline>;
  createdAt: string; updatedAt: string;
  ageGroups: AgeGroup[];
  schedules: { hoursGuide?: { note: string } | null; hoursSource?: string; hoursVersion?: string; hoursObserved?: string; id: string; label: string; startDate: string; endDate: string; startTime: string | null; endTime: string | null; earlyDropOff?: string | null; latePickup?: string | null; minGrade?: number | null; maxGrade?: number | null; minAge?: number | null; maxAge?: number | null }[];
  pricing: { scheduleId?:string|null; id: string; label: string; amount: number; unit: string }[];
}

interface Provider { id: string; name: string; domain: string | null; }

interface AgeGroup {
  id: string; label: string;
  minAge: number | null; maxAge: number | null;
  minGrade: number | null; maxGrade: number | null;
}

interface PendingProposal {
  id: string; createdAt: string; overallConfidence: number;
  fieldCount: number | null; appliedFields: string[];
}

// ── Coverage meter ────────────────────────────────────────────────────────────


function CoverageMeter({ coverage }: {
  coverage: CoverageResult | null;
}) {
  if (!coverage) return null;
  const { covered, missing, unattested, pct } = coverage;
  const total = covered.length + missing.length + unattested.length;
  const isVerified = missing.length === 0 && unattested.length === 0;
  const color = isVerified ? 'bg-pine-500' : pct >= 67 ? 'bg-amber-400' : 'bg-red-400';

  return (
    <div className="rounded-xl border border-cream-300 dark:border-bark-500 p-3.5 space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-bark-500 dark:text-cream-300 uppercase tracking-wide">
          Field Coverage
        </span>
        <span className={cn(
          'text-xs font-bold px-2 py-0.5 rounded-full',
          isVerified ? 'bg-pine-100 text-pine-700 dark:bg-pine-900/30 dark:text-pine-300'
            : pct >= 67 ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300'
            : 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300'
        )}>
          {covered.length}/{total} covered
        </span>
      </div>
      <div className="w-full h-1.5 rounded-full bg-cream-200 dark:bg-bark-600 overflow-hidden">
        <div className={cn('h-full rounded-full transition-all', color)} style={{ width: `${pct}%` }} />
      </div>
      {isVerified && (
        <p className="text-xs text-pine-600 dark:text-pine-400 flex items-center gap-1">
          <ShieldCheck className="w-3.5 h-3.5" />
          All camp and session requirements are covered.
        </p>
      )}
    </div>
  );
}

// ── Provider field ────────────────────────────────────────────────────────────

function ProviderField({ campId, organizationName, provider }: {
  campId: string;
  organizationName: string | null;
  provider: Provider | null;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(organizationName ?? '');
  const { saving, error, setError, saveJson } = useAdminSave();
  const [currentOrgName, setCurrentOrgName] = useState(organizationName);

  async function save() {
    const organizationName = draft.trim() || null;
    if (!await saveJson(`/api/admin/camps/${campId}`, { organizationName })) return;
    setCurrentOrgName(organizationName);
    setEditing(false);
  }

  const field = {
    id: 'camp-provider',
    tabIndex: -1,
    className: 'group scroll-mt-24 rounded-lg focus:ring-2 focus:ring-pine-500 focus:ring-offset-4',
  };
  if (provider) {
    return (
      <div {...field}>
        <dt className="text-xs text-bark-300 dark:text-bark-300 font-semibold uppercase tracking-wide mb-0.5">Provider</dt>
        <dd className="flex items-center gap-2">
          <Building2 className="w-3.5 h-3.5 text-pine-500 shrink-0" />
          <Link href={`/admin/providers/${provider.id}`}
            className="text-sm text-pine-600 hover:text-pine-700 dark:text-pine-400 dark:hover:text-pine-300 transition-colors">
            {provider.name}
          </Link>
          {provider.domain && <span className="text-xs text-bark-300">{provider.domain}</span>}
        </dd>
      </div>
    );
  }

  return (
    <div {...field}>
      <dt className="text-xs text-bark-300 dark:text-bark-300 font-semibold uppercase tracking-wide mb-0.5">Organization</dt>
      <dd className="flex items-start gap-2">
        {editing && error && <p role="alert" className="text-xs text-red-600">{error}</p>}
        {editing ? (
          <div className="flex-1 flex items-start gap-1.5">
            <input autoFocus value={draft} onChange={e => setDraft(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') { setDraft(currentOrgName ?? ''); setEditing(false); } }}
              placeholder="Organization name…"
              className="flex-1 text-sm border border-cream-300 dark:border-bark-500 dark:bg-bark-700 dark:text-cream-200 rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-pine-400" />
            <button aria-label={`Save organization`} onClick={save} disabled={saving}
              className="p-1.5 rounded-lg text-pine-600 hover:bg-pine-50 disabled:opacity-40 mt-0.5">
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
            </button>
            <button aria-label="Cancel edit" disabled={saving} onClick={() => { setDraft(currentOrgName ?? ''); setEditing(false); }}
              className="p-1.5 rounded-lg text-bark-300 hover:bg-cream-100 mt-0.5"><X className="w-4 h-4" /></button>
          </div>
        ) : (
          <div className="flex-1 flex items-start justify-between gap-2">
            <span className={cn('text-sm', !currentOrgName ? 'text-bark-200 italic' : 'text-bark-600 dark:text-cream-300')}>
              {currentOrgName || 'No organization'}
            </span>
            <button aria-label={`Edit organization`} onClick={() => { setError(''); setEditing(true); }}
              className="p-1 rounded text-bark-300 hover:text-bark-500 hover:bg-cream-100 dark:hover:bg-bark-600 transition-all shrink-0">
              <Pencil className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </dd>
      {!currentOrgName && (
        <dd className="text-xs text-bark-200 mt-1">
          Set org name — a Provider record will be linked automatically on the next crawl.
        </dd>
      )}
    </div>
  );
}

// ── Neighborhood autocomplete input ──────────────────────────────────────────

function NeighborhoodField({ campId, value, communitySlug }: { campId: string; value: string | null; communitySlug: string }) {
  const [editing, setEditing] = useState(false);
  const [current, setCurrent] = useState(value);
  const [draft, setDraft] = useState(value ?? '');
  const { saving, error, setError, saveJson } = useAdminSave();
  const [options, setOptions] = useState<string[]>([]);
  const listId = `nbhd-${campId}`;

  useEffect(() => {
    fetch(`/api/admin/neighborhoods?community=${communitySlug}`)
      .then(r => r.ok ? r.json() : []).then(rows => { if (Array.isArray(rows)) setOptions(rows); }).catch(() => {});
  }, [communitySlug]);

  async function save() {
    const neighborhood = draft.trim() || null;
    if (!await saveJson(`/api/admin/camps/${campId}`, { neighborhood })) return;
    setCurrent(neighborhood);
    setEditing(false);
    if (neighborhood && !options.includes(neighborhood)) {
      const res = await fetch('/api/admin/neighborhoods', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ communitySlug, name: neighborhood }),
      }).catch(() => null);
      if (res?.ok) setOptions(prev => [...prev, neighborhood].sort());
      else setError('Camp saved. Could not add this neighborhood to suggestions.');
    }
  }

  return (
    <div id="camp-neighborhood" tabIndex={-1} className="group scroll-mt-24 rounded-lg focus:ring-2 focus:ring-pine-500 focus:ring-offset-4">
      <dt className="text-xs text-bark-300 dark:text-bark-300 font-semibold uppercase tracking-wide mb-0.5">Neighborhood</dt>
      <dd className="flex items-start gap-2">
        {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
        {editing ? (
          <div className="flex-1 flex items-start gap-1.5">
            <datalist id={listId}>
              {options.map(n => <option key={n} value={n} />)}
            </datalist>
            <input
              autoFocus list={listId} value={draft}
              onChange={e => setDraft(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') { setDraft(current ?? ''); setEditing(false); } }}
              placeholder="Start typing or select…"
              className="flex-1 text-sm border border-cream-300 dark:border-bark-500 dark:bg-bark-700 dark:text-cream-200 rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-pine-400"
            />
            <button aria-label={`Save neighborhood`} onClick={save} disabled={saving}
              className="p-1.5 rounded-lg text-pine-600 hover:bg-pine-50 disabled:opacity-40 mt-0.5">
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
            </button>
            <button aria-label="Cancel edit" disabled={saving} onClick={() => { setDraft(current ?? ''); setEditing(false); }}
              className="p-1.5 rounded-lg text-bark-300 hover:bg-cream-100 mt-0.5"><X className="w-4 h-4" /></button>
          </div>
        ) : (
          <div className="flex-1 flex items-start justify-between gap-2">
            <span className={cn('text-sm', !current ? 'text-bark-200 italic' : 'text-bark-600 dark:text-cream-300')}>
              {current || 'Not set'}
            </span>
            <button aria-label={`Edit neighborhood`} onClick={() => { setDraft(current ?? ''); setError(''); setEditing(true); }}
              className="p-1 rounded text-bark-300 hover:text-bark-500 hover:bg-cream-100 dark:hover:bg-bark-600 transition-all shrink-0">
              <Pencil className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </dd>
    </div>
  );
}

// ── Age group editor ──────────────────────────────────────────────────────────

function AgeGroupsEditor({ campId, initial, isAttested, onAttest }: {
  campId: string; initial: AgeGroup[];
  isAttested?: boolean; onAttest?: () => Promise<void>;
}) {
  const [groups, setGroups] = useState<AgeGroup[]>(initial);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Omit<AgeGroup, 'id'>[]>([]);
  const { saving, error, setError, saveJson } = useAdminSave();

  function startEdit() {
    setError('');
    setDraft(groups.map(g => ({ label: g.label, minAge: g.minAge, maxAge: g.maxAge, minGrade: g.minGrade, maxGrade: g.maxGrade })));
    setEditing(true);
  }

  function updateRow(i: number, field: keyof Omit<AgeGroup, 'id'>, val: string) {
    setDraft(prev => prev.map((r, idx) => {
      if (idx !== i) return r;
      if (field === 'minGrade' || field === 'maxGrade') {
        return { ...r, [field]: parseGradeInput(val) };
      }
      const numVal = val === '' ? null : Number(val);
      return { ...r, [field]: field === 'label' ? val : (isNaN(numVal as number) ? null : numVal) };
    }));
  }

  function addRow() {
    setDraft(prev => [...prev, { label: '', minAge: null, maxAge: null, minGrade: null, maxGrade: null }]);
  }

  async function save() {
    const saved = await saveJson<AgeGroup[]>(`/api/admin/camps/${campId}/age-groups`, { ageGroups: draft }, 'PUT');
    if (saved) {
      setGroups(saved);
      setEditing(false);
    }
  }

  const [attestingAg, setAttestingAg] = useState(false);

  if (!editing) {
    return (
      <div id="eligibility" className="glass-panel scroll-mt-20 p-5">
        <div className="flex items-center justify-between mb-3">
          <h3 className="font-display font-bold text-bark-600 dark:text-cream-200 text-sm uppercase tracking-wide">Age groups</h3>
          <div className="flex items-center gap-2">
            {onAttest && groups.length > 0 && !isAttested && (
              <button onClick={async () => { setAttestingAg(true); await onAttest(); setAttestingAg(false); }}
                disabled={attestingAg}
                className="flex items-center gap-1 text-xs px-1.5 py-0.5 rounded border border-pine-200 dark:border-pine-700 text-pine-600 dark:text-pine-400 hover:bg-pine-50 dark:hover:bg-pine-900/20 transition-colors disabled:opacity-50">
                {attestingAg ? <Loader2 className="w-3 h-3 animate-spin" /> : <ShieldCheck className="w-3 h-3" />}
                Attest
              </button>
            )}
            {onAttest && groups.length > 0 && isAttested && (
              <span className="text-xs text-pine-500 dark:text-pine-400 flex items-center gap-0.5"><ShieldCheck className="w-3 h-3" /></span>
            )}
            <button onClick={startEdit}
              className="flex items-center gap-1 text-xs text-bark-300 hover:text-bark-500 dark:hover:text-cream-300 transition-colors">
              <Pencil className="w-3.5 h-3.5" /> Edit
            </button>
          </div>
        </div>
        {groups.length === 0 ? (
          <p className="text-sm text-bark-200 italic">Not set</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {groups.map(ag => (
              <span key={ag.id} className="text-xs px-2.5 py-1 bg-cream-100 dark:bg-bark-700 border border-cream-300 dark:border-bark-500 rounded-full text-bark-500 dark:text-cream-300">
                {ag.label}
                {(ag.minAge != null || ag.maxAge != null) && (
                  <span className="text-bark-300 ml-1">
                    {ag.minAge != null && ag.maxAge != null ? `${ag.minAge}–${ag.maxAge} yrs`
                      : ag.minAge != null ? `${ag.minAge}+ yrs`
                      : `up to ${ag.maxAge} yrs`}
                  </span>
                )}
                {(ag.minGrade != null || ag.maxGrade != null) && (
                  <span className="text-bark-300 ml-1">
                    {ag.minGrade != null && ag.maxGrade != null ? `Gr ${formatGradeValue(ag.minGrade)}–${formatGradeValue(ag.maxGrade)}`
                      : ag.minGrade != null ? `Gr ${formatGradeValue(ag.minGrade)}+`
                      : `up to Gr ${formatGradeValue(ag.maxGrade)}`}
                  </span>
                )}
              </span>
            ))}
          </div>
        )}
        <p className="text-xs text-bark-200 mt-2">
          Families filter by grade when listed, otherwise by age. Use the provider’s exact limits in the label.
        </p>
      </div>
    );
  }

  return (
    <div id="eligibility" className="glass-panel scroll-mt-20 p-5">
      <div className="flex items-center justify-between mb-3">
        <h3 className="font-display font-bold text-bark-600 dark:text-cream-200 text-sm uppercase tracking-wide">Age groups</h3>
        <p className="text-xs text-bark-300">Editing — changes replace all existing groups</p>
      </div>

      <div className="space-y-2 mb-3 overflow-x-auto">
        <div className="grid min-w-[490px] grid-cols-[1fr_60px_60px_80px_80px_28px] gap-1.5 text-xs text-bark-300 font-semibold uppercase tracking-wide px-1">
          <span>Label</span><span>Min Age</span><span>Max Age</span><span>Min Gr</span><span>Max Gr</span><span />
        </div>
        {draft.map((row, i) => (
          <div key={i} className="grid min-w-[490px] grid-cols-[1fr_60px_60px_80px_80px_28px] gap-1.5 items-center">
            <input disabled={saving} aria-label={`Group ${i + 1} label`} value={row.label} onChange={e => updateRow(i, 'label', e.target.value)}
              placeholder="e.g. K–2nd, Ages 6–8"
              className="text-sm border border-cream-300 dark:border-bark-500 dark:bg-bark-700 dark:text-cream-200 rounded-lg px-2 py-1 focus:outline-none focus:border-pine-400" />
            {(['minAge','maxAge'] as const).map(f => (
              <input disabled={saving} aria-label={`Group ${i + 1} ${f}`} key={f} type="number" min={0} max={99}
                value={row[f] ?? ''}
                onChange={e => updateRow(i, f, e.target.value)}
                className="text-sm border border-cream-300 dark:border-bark-500 dark:bg-bark-700 dark:text-cream-200 rounded-lg px-2 py-1 focus:outline-none focus:border-pine-400 text-center" />
            ))}
            {(['minGrade','maxGrade'] as const).map(f => (
              <select key={f} disabled={saving} aria-label={`Group ${i + 1} ${f === 'minGrade' ? 'minimum' : 'maximum'} grade`}
                className="min-w-0 rounded border border-cream-300 bg-transparent px-1 py-1 text-sm dark:border-bark-500"
                value={row[f] ?? ''} onChange={e => updateRow(i, f, e.target.value)}>
                <option value="">—</option>
                {Array.from({ length: 14 }, (_, n) => n - 1).map(grade => (
                  <option key={grade} value={grade}>{formatGradeValue(grade)}</option>
                ))}
                {(row[f] ?? 0) > 12 && <option value={row[f]!}>{row[f]}</option>}
              </select>
            ))}
            <button disabled={saving} aria-label={`Remove group ${i + 1}`} onClick={() => setDraft(prev => prev.filter((_, idx) => idx !== i))}
              className="p-1 text-bark-200 hover:text-red-400 transition-colors"><Trash2 className="w-3.5 h-3.5" /></button>
          </div>
        ))}
      </div>

      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <button disabled={saving} onClick={addRow}
        className="flex items-center gap-1 text-xs text-pine-500 hover:text-pine-700 mb-4">
        <Plus className="w-3.5 h-3.5" /> Add row
      </button>

      <div className="flex items-center gap-2">
        <button onClick={save} disabled={saving}
          className="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-xl bg-pine-600 text-white hover:bg-pine-700 disabled:opacity-50 transition-colors">
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
          Save age groups
        </button>
        <button onClick={() => setEditing(false)}
          className="text-sm px-3 py-1.5 rounded-xl text-bark-400 hover:bg-cream-100 dark:hover:bg-bark-600 transition-colors">
          Cancel
        </button>
      </div>
    </div>
  );
}

// ── Editable field (generic) ──────────────────────────────────────────────────

// Which season the status and dates above describe. Saving any of them sets
// it. Staff change it here when a provider opens next season early.
function RegistrationSeasonField({ camp }: { camp: Camp }) {
  const { saving, error, saveJson } = useAdminSave();
  const kind = { campType: (camp.campType ?? 'SUMMER_DAY') as CampType, campTypes: camp.campTypes as CampType[] };
  const choices = registrationSeasonChoices(kind);
  const saved = camp.registrationSeason ?? null;
  const ended = saved != null && saved < choices[1].season &&
    !((camp.registrationOpenDate ?? '') >= denverDate()) && !((camp.registrationCloseDate ?? '') >= denverDate());
  return (
    <div id="camp-registrationSeason">
      <dt className="text-xs text-bark-300 font-semibold uppercase tracking-wide mb-0.5">
        <label htmlFor="registration-season">Registration details describe</label>
      </dt>
      <dd>
        <select id="registration-season" disabled={saving} value={saved ?? ''} aria-describedby="registration-season-note"
          onChange={(event) => saveJson(`/api/admin/camps/${camp.id}`, { registrationSeason: event.target.value || null })}
          className="text-sm border rounded px-2 py-1.5 border-cream-300 dark:border-bark-500 dark:bg-bark-700 dark:text-cream-200">
          <option value="">Not recorded</option>
          {saved != null && !choices.some(c => c.season === saved) &&
            <option value={saved}>{registrationSeasonLabel(saved, kind)}</option>}
          {choices.map(c => <option key={c.season} value={c.season}>{c.label}</option>)}
        </select>
        <p id="registration-season-note" className="mt-1 text-xs text-bark-400 dark:text-cream-400">
          {ended
            ? 'That season is over. Families see “Check Website” until you save the current status or choose the current season.'
            : 'Set when the status or dates are saved or approved.'}
        </p>
        {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
      </dd>
    </div>
  );
}

function EditableField({
  campId, field, label, value, type = 'text', onAttest, isAttested,
  timeline,
}: {
  campId: string; field: string; label: string;
  value: unknown; type?: 'text' | 'textarea' | 'select' | 'boolean' | 'date';
  onAttest?: () => Promise<void>;
  isAttested?: boolean;
  timeline?: FieldTimeline | null;
}) {
  const [editing, setEditing] = useState(false);
  const [current, setCurrent] = useState(value);
  const [draft, setDraft] = useState<unknown>(normalizeEditableValue(field, value, type));
  const { saving, error, setError, saveJson } = useAdminSave();
  const [attesting, setAttesting] = useState(false);

  async function handleAttest() {
    if (!onAttest) return;
    setAttesting(true);
    await onAttest();
    setAttesting(false);
  }

  async function save() {
    const next = parseEditableValue(field, draft, type);
    if (!await saveJson(`/api/admin/camps/${campId}`, { [field]: next })) return;
    setCurrent(next);
    setEditing(false);
  }

  function cancel() {
    setDraft(normalizeEditableValue(field, current, type));
    setEditing(false);
  }

  return (
    <div id={'camp-' + field} tabIndex={-1} className="group scroll-mt-24 rounded-lg focus:ring-2 focus:ring-pine-500 focus:ring-offset-4">
      <dt className="text-xs text-bark-300 dark:text-bark-300 font-semibold uppercase tracking-wide mb-0.5">{label}</dt>
      <FieldTimelineNote timeline={timeline} className="mb-1 text-[11px] text-bark-300" />
      <dd className="flex items-start gap-2">
        {editing && error && <p role="alert" className="text-xs text-red-600">{error}</p>}
        {editing ? (
          <div className="flex-1 flex items-start gap-1.5">
            <CampFieldInput
              field={field}
              value={draft}
              onChange={setDraft}
              onCommit={save}
              onCancel={cancel}
              className="border-cream-300 dark:border-bark-500 dark:bg-bark-700 dark:text-cream-200 focus:border-pine-400"
            />
            <button aria-label={`Save ${label}`} onClick={save} disabled={saving}
              className="p-1.5 rounded-lg text-pine-600 hover:bg-pine-50 disabled:opacity-40 transition-colors mt-0.5">
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
            </button>
            <button aria-label="Cancel edit" disabled={saving} onClick={cancel}
              className="p-1.5 rounded-lg text-bark-300 hover:bg-cream-100 transition-colors mt-0.5">
              <X className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <div className="flex-1 flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1 text-sm text-bark-600 dark:text-cream-300">
              <CampFieldValue value={current} field={field} />
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {onAttest && !isAttested && (
                <button aria-label={`Attest ${label}`} onClick={handleAttest} disabled={attesting}
                  className="flex items-center gap-1 text-xs px-1.5 py-0.5 rounded border border-pine-200 dark:border-pine-700 text-pine-600 dark:text-pine-400 hover:bg-pine-50 dark:hover:bg-pine-900/20 transition-colors disabled:opacity-50"
                  title="Attest this field as reviewed/confirmed">
                  {attesting ? <Loader2 className="w-3 h-3 animate-spin" /> : <ShieldCheck className="w-3 h-3" />}
                  Attest
                </button>
              )}
              {onAttest && isAttested && (
                <span className="text-xs text-pine-500 dark:text-pine-400 flex items-center gap-0.5" title="Field attested">
                  <ShieldCheck className="w-3 h-3" />
                </span>
              )}
              <button aria-label={`Edit ${label}`} onClick={() => { setDraft(normalizeEditableValue(field, current, type)); setError(''); setEditing(true); }}
                className="p-1 rounded text-bark-300 hover:text-bark-500 hover:bg-cream-100 dark:hover:bg-bark-600 transition-all"
                title={`Edit ${label}`}>
                <Pencil className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </dd>
    </div>
  );
}

// ── Read-only field (derived/system-computed values; no edit affordance) ───────

function ReadOnlyField({
  label, value, field, timeline,
}: {
  label: string; value: unknown; field: string; timeline?: FieldTimeline | null;
}) {
  return (
    <div className="group">
      <dt className="text-xs text-bark-300 dark:text-bark-300 font-semibold uppercase tracking-wide mb-0.5">{label}</dt>
      <FieldTimelineNote timeline={timeline} className="mb-1 text-[11px] text-bark-300" />
      <dd className="flex items-start gap-2">
        <div className="min-w-0 flex-1 text-sm text-bark-600 dark:text-cream-300">
          <CampFieldValue value={value} field={field} />
        </div>
      </dd>
    </div>
  );
}

// ── Inline attest button (for section headers) ────────────────────────────────

function AttestInlineButton({ isAttested, onAttest }: { isAttested: boolean; onAttest: () => Promise<void> }) {
  const [attesting, setAttesting] = useState(false);
  if (isAttested) {
    return <span className="text-xs text-pine-500 dark:text-pine-400 flex items-center gap-0.5"><ShieldCheck className="w-3 h-3" /></span>;
  }
  return (
    <button onClick={async () => { setAttesting(true); await onAttest(); setAttesting(false); }} disabled={attesting}
      className="flex items-center gap-1 text-xs px-1.5 py-0.5 rounded border border-pine-200 dark:border-pine-700 text-pine-600 dark:text-pine-400 hover:bg-pine-50 dark:hover:bg-pine-900/20 transition-colors disabled:opacity-50">
      {attesting ? <Loader2 className="w-3 h-3 animate-spin" /> : <ShieldCheck className="w-3 h-3" />}
      Attest
    </button>
  );
}

// ── Mark Verified button ──────────────────────────────────────────────────────

function MarkVerifiedButton({ campId, status }: { campId: string; status: string | null }) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // Verification Gaps from the mark_verified response (bulkAttestCamp's derived
  // outcome, verification-authority--deliver-plan.md Wave 4/5) — populated only
  // after a real attempt, so we know whether a non-VERIFIED result still has
  // requirements outstanding (e.g. an unresolved Sessions rollup) to surface to
  // the admin instead of silently no-oping.
  const [gaps, setGaps] = useState<string[] | null>(null);

  async function markVerified() {
    if (!window.confirm('Have you checked the description, type, category, registration status, city, website, age groups and prices against the provider? This records your confirmation of the saved camp details, including blank text fields. Sessions and empty lists need separate checks.')) return;
    setSaving(true);
    setError(null);
    const res = await fetch(`/api/admin/camps/${campId}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'mark_verified' }),
    }).catch(() => null);
    if (res?.ok) {
      const body: { dataConfidence: string; gaps: string[] } = await res.json();
      setGaps(body.gaps);
      // The button shows the status the server renders, never a copy kept
      // here: re-read it, as every edit and attestation on this page does.
      startRefresh(() => router.refresh());
    } else {
      const body = await res?.json().catch(() => null) as { error?: string } | null | undefined;
      setError(body?.error ?? 'Could not confirm the camp details.');
    }
    setSaving(false);
  }

  const busy = saving || refreshing;
  const isVerified = status === 'VERIFIED';
  const gapCount = gaps?.length ?? 0;
  return (
    <div className="flex flex-col items-end gap-0.5">
      <button
        onClick={isVerified ? undefined : markVerified}
        disabled={busy || isVerified}
        data-testid="mark-verified"
        className={cn(
          'flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border transition-colors',
          isVerified
            ? 'border-pine-300 bg-pine-50 dark:bg-pine-900/20 text-pine-600 dark:text-pine-300 cursor-default'
            : 'border-cream-300 dark:border-bark-500 text-bark-400 hover:border-pine-300 hover:text-pine-600 hover:bg-pine-50 dark:hover:bg-pine-900/20'
        )}
        title={isVerified ? 'All key fields confirmed accurate' : 'Confirm the saved camp details you checked against the provider'}
      >
        {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
        {isVerified ? 'Verified' : 'Confirm camp details'}
      </button>
      {error && (
        <p role="alert" data-testid="mark-verified-error" className="max-w-xs text-right text-xs text-red-600">{error}</p>
      )}
      {!isVerified && !busy && gaps !== null && (
        <a className="text-xs underline text-pine-700" href="#verification">
          {gapCount > 0 ? `Check ${gapCount} remaining requirement${gapCount === 1 ? '' : 's'}` : 'Check verification requirements'}
        </a>
      )}
    </div>
  );
}

// ── Multi-select checkbox field ───────────────────────────────────────────────

function MultiSelectField({ campId, field, label, value, options }: {
  campId: string;
  field: string;
  label: string;
  value: string[];
  options: { value: string; label: string }[];
}) {
  const [current, setCurrent] = useState<string[]>(value ?? []);
  const { saving, error, setError, saveJson } = useAdminSave();

  async function toggle(opt: string) {
    const next = current.includes(opt)
      ? current.filter(v => v !== opt)
      : [...current, opt];
    if (!next.length) return setError('Keep at least one option selected.');
    if (await saveJson(`/api/admin/camps/${campId}`, { [field]: next })) setCurrent(next);
  }

  return (
    <div>
      <dt className="text-xs text-bark-300 dark:text-bark-300 font-semibold uppercase tracking-wide mb-1">
        {label} {saving && <Loader2 className="inline w-3 h-3 animate-spin ml-1" />}
      </dt>
      <dd className="flex flex-wrap gap-2">
        {options.map(opt => (
          <label key={opt.value} className="flex items-center gap-1.5 cursor-pointer">
            <input
              disabled={saving}
              type="checkbox"
              checked={current.includes(opt.value)}
              onChange={() => toggle(opt.value)}
              className="rounded border-cream-300 text-pine-500 focus:ring-pine-400"
            />
            <span className="text-sm text-bark-500 dark:text-cream-300">{opt.label}</span>
          </label>
        ))}
        {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
      </dd>
    </div>
  );
}

// ── Crawl source and action ───────────────────────────────────────────────────

// Where the crawler reads this camp. The crawl itself starts from the page header.
function CrawlSource({ camp, pending }: { camp: Camp; pending: number }) {
  const source = safeExternalHref(camp.websiteUrl);
  return (
    <div className="glass-panel space-y-2 p-5 text-sm">
      <h3 className="font-display font-bold text-bark-600 dark:text-cream-200 text-sm uppercase tracking-wide">Source pages</h3>
      {source ? (
        <p className="[overflow-wrap:anywhere]">
          <a href={source} target="_blank" rel="noopener noreferrer" className="underline text-pine-700">
            {camp.websiteUrl} ↗
          </a>
        </p>
      ) : camp.websiteUrl ? (
        <p className="[overflow-wrap:anywhere]">{camp.websiteUrl}</p>
      ) : (
        <p>No website URL is saved, so this camp cannot be crawled.</p>
      )}
      {/* Dates, rates or a price grid kept on a page of their own. Read with the main page. */}
      <MorePages key={(camp.morePages ?? []).join('\n')} campId={camp.id} mainPage={camp.websiteUrl} pages={camp.morePages ?? []} />
      <p className="text-xs text-bark-500">
        <a href="#camp-websiteUrl" className="underline">{camp.websiteUrl ? 'Change the website URL' : 'Add a website URL'}</a>
        {' '}or the heading on the provider’s page under Details.
      </p>
      {camp.archivedAt ? (
        <p>Archived camps are not crawled.</p>
      ) : pending > 0 ? (
        <p>Review the pending changes under Open work before crawling again.</p>
      ) : null}
    </div>
  );
}

// ── Main editor ───────────────────────────────────────────────────────────────

export function CampEditor({
  camp, pendingProposals = [], siteHints, domain = '', provider = null, coverage = null, history, registrationPrep, registrationEvents, careQuotes,
}: {
  camp: Camp; pendingProposals?: PendingProposal[];
  siteHints?: SiteHint[]; domain?: string; provider?: Provider | null;
  coverage?: CoverageResult | null;
  /** Rendered first in the History section: the record's links and status panel. */
  history?: ReactNode;
  /** Staff checklist of steps before registration opens. Absent while its switch is off. */
  registrationPrep?: ReactNode;
  /** Staff care and fee rules for full-day quotes. Renders nothing while its switch is off. */
  careQuotes?: ReactNode;
  /** Staff registration dates (openings, closings, aid, lotteries). Absent while its switch is off. */
  registrationEvents?: ReactNode;
}) {
  // Next updates history without setting the browser's CSS :target on a client transition.
  // Move keyboard focus with the viewport so Tab reaches the editor for the requested field.
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (!id.startsWith('camp-') && id !== 'schedules' && id !== 'pricing') return;
    const target = document.getElementById(id);
    if (!target || target.getAttribute('tabindex') !== '-1') return;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'start', behavior: 'instant' });
  }, [camp.id]);

  const fieldSources = camp.fieldSources;
  const [attestError, setAttestError] = useState<string | null>(null);
  const fieldTimeline = camp.fieldTimeline ?? {};
  // Use the same calendar day on the server and in a staff browser in another zone.
  const recordDate = (value: string | Date) =>
    formatCampDate(value, { month: 'short', day: 'numeric', year: 'numeric', timeZone: communityTimeZone(camp.communitySlug) ?? 'UTC' });
  const router = useRouter();

  async function attest(field: string) {
    setAttestError(null);
    // The attest route records an override and requires its reason.
    const notes = window.prompt(`Why is the ${field} value correct? (required to attest it)`)?.trim();
    if (!notes) {
      setAttestError(`Not attested: ${field} needs a reason.`);
      return;
    }
    const res = await fetch(`/api/admin/camps/${camp.id}/attest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: [field], notes }),
    }).catch(() => null);
    if (res?.ok) {
      // An attestation can change the camp's status.
      router.refresh();
    } else {
      const body = await res?.json().catch(() => null) as { error?: string } | null | undefined;
      setAttestError(`Could not attest ${field}: ${body?.error ?? 'the request failed'}.`);
    }
  }

  function attestProp(field: string) { return () => attest(field); }
  function isAttested(field: string) { return !!fieldSources?.[field]?.approvedAt && !fieldSources[field].correctedBy; }

  return (
    <div className="space-y-8">
      {attestError && (
        // Fixed, so it shows next to whichever field's Attest button was clicked.
        <div role="alert" data-testid="attest-error"
          className="fixed bottom-20 left-1/2 z-50 flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 shadow-lg dark:border-red-800/50 dark:bg-red-950 dark:text-red-300">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span className="flex-1">{attestError}</span>
          <button onClick={() => setAttestError(null)} aria-label="Dismiss" className="shrink-0 rounded p-0.5 hover:bg-red-100 dark:hover:bg-red-900/40">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <RecordSection id="details" title="Details">
      {/* Field coverage meter */}
      <CoverageMeter coverage={coverage} />

      {/* Core info */}
      <div className="glass-panel p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <h3 className="font-display font-bold text-bark-600 dark:text-cream-200 text-sm uppercase tracking-wide">Core info</h3>
          <MarkVerifiedButton campId={camp.id} status={camp.dataConfidence} />
        </div>
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-4">
          <EditableField
            campId={camp.id}
            field="name"
            label="Name"
            value={camp.name}
            timeline={fieldTimeline.name}
          />
          <ProviderField campId={camp.id} organizationName={camp.organizationName} provider={provider} />
          <EditableField key={JSON.stringify(["websiteUrl", camp.websiteUrl])} campId={camp.id} field="websiteUrl" label="Website URL" value={camp.websiteUrl}
            onAttest={attestProp('websiteUrl')} isAttested={isAttested('websiteUrl')} timeline={fieldTimeline.websiteUrl} />
          {/* Staff only. Picks this program out of several on one provider page. */}
          <EditableField campId={camp.id} field="programHeading" label="Heading on provider’s page (if different)"
            value={camp.programHeading ?? null} timeline={fieldTimeline.programHeading} />
          <MultiSelectField campId={camp.id} field="campTypes" label="Camp Types" value={camp.campTypes ?? []}
            options={[
              { value: 'SUMMER_DAY', label: 'Summer Day' },
              { value: 'SLEEPAWAY', label: 'Sleepaway' },
              { value: 'FAMILY', label: 'Family' },
              { value: 'VIRTUAL', label: 'Virtual' },
              { value: 'WINTER_BREAK', label: 'Winter Break' },
              { value: 'SCHOOL_BREAK', label: 'School Break' },
            ]} />
          <MultiSelectField campId={camp.id} field="categories" label="Categories" value={camp.categories ?? []}
            options={[
              { value: 'SPORTS', label: 'Sports' },
              { value: 'ARTS', label: 'Arts' },
              { value: 'STEM', label: 'STEM' },
              { value: 'NATURE', label: 'Nature' },
              { value: 'ACADEMIC', label: 'Academic' },
              { value: 'MUSIC', label: 'Music' },
              { value: 'THEATER', label: 'Theater' },
              { value: 'COOKING', label: 'Cooking' },
              { value: 'MULTI_ACTIVITY', label: 'Multi-Activity' },
              { value: 'OTHER', label: 'Other' },
            ]} />
          <EditableField key={JSON.stringify(["registrationStatus", camp.registrationStatus])} campId={camp.id} field="registrationStatus" label="Registration Status" value={camp.registrationStatus} type="select"
            onAttest={attestProp('registrationStatus')} isAttested={isAttested('registrationStatus')} timeline={fieldTimeline.registrationStatus} />
          <EditableField campId={camp.id} field="registrationOpenDate" label="Registration Open Date" value={camp.registrationOpenDate} type="date" timeline={fieldTimeline.registrationOpenDate} />
          <EditableField campId={camp.id} field="registrationOpenTime" label={`Registration opening time (${communityTimeZone(camp.communitySlug) === 'America/Chicago' ? 'Central time' : communityTimeZone(camp.communitySlug) ? 'Mountain time' : 'local time; families see the date only'}, AM or PM)`} value={camp.registrationOpenTime} timeline={fieldTimeline.registrationOpenTime} />
          <EditableField campId={camp.id} field="registrationCloseDate" label="Registration Close Date" value={camp.registrationCloseDate} type="date" timeline={fieldTimeline.registrationCloseDate} />
          <RegistrationSeasonField key={String(camp.registrationSeason)} camp={camp} />
          {/* dataConfidence is derived (lib/admin/verification-authority.ts is the sole computer of it) — read-only here; MarkVerifiedButton above is the only UI action that can move it. */}
          <ReadOnlyField label="Data Confidence" value={camp.dataConfidence} field="dataConfidence" timeline={fieldTimeline.dataConfidence} />
          <EditableField campId={camp.id} field="lunchIncluded" label="Lunch Included" value={camp.lunchIncluded} type="boolean" timeline={fieldTimeline.lunchIncluded} />
        </dl>
      </div>

      {/* Description */}
      <div className="glass-panel p-5">
        <h3 className="font-display font-bold text-bark-600 dark:text-cream-200 text-sm uppercase tracking-wide mb-4">Description and details</h3>
        <dl className="space-y-4">
          <EditableField key={JSON.stringify(["description", camp.description])} campId={camp.id} field="description" label="Description (public)" value={camp.description} type="textarea"
            onAttest={attestProp('description')} isAttested={isAttested('description')} timeline={fieldTimeline.description} />
          <EditableField campId={camp.id} field="interestingDetails" label="Interesting Details (public callout)" value={camp.interestingDetails} type="textarea" timeline={fieldTimeline.interestingDetails} />
          <EditableField campId={camp.id} field="paymentTerms" label="Payment terms (public: deposit and when the balance is due)" value={camp.paymentTerms ?? null} type="textarea" timeline={fieldTimeline.paymentTerms} />
          <EditableField campId={camp.id} field="notes" label="Internal Notes (admin only — not shown publicly)" value={camp.notes} type="textarea" timeline={fieldTimeline.notes} />
        </dl>
      </div>

      {/* Location */}
      <div id="camp-city" className="glass-panel scroll-mt-20 p-5">
        <h3 className="font-display font-bold text-bark-600 dark:text-cream-200 text-sm uppercase tracking-wide mb-4">Location</h3>
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-4">
          <EditableField key={JSON.stringify(["city", camp.city])} campId={camp.id} field="city" label="City" value={camp.city}
            onAttest={attestProp('city')} isAttested={isAttested('city')} timeline={fieldTimeline.city} />
          <EditableField campId={camp.id} field="state" label="State" value={camp.state} timeline={fieldTimeline.state} />
          <EditableField key={JSON.stringify(["zip", camp.zip])} campId={camp.id} field="zip" label="ZIP Code" value={camp.zip} timeline={fieldTimeline.zip} />
          <NeighborhoodField key={camp.neighborhood} campId={camp.id} value={camp.neighborhood} communitySlug={camp.communitySlug} />
        </dl>
        <dl className="mt-4">
          <EditableField key={JSON.stringify(["address", camp.address])} campId={camp.id} field="address" label="Street Address" value={camp.address} timeline={fieldTimeline.address} />
        </dl>
        <p className="mt-1 text-xs text-bark-400">Enter the street address only, such as 4001 E Iliff Ave. Use the neighborhood field above for the area.</p>
      </div>

      <div className="glass-panel p-5">
        <h3 className="font-display font-bold text-bark-600 dark:text-cream-200 text-sm uppercase tracking-wide mb-4">Contact and apply</h3>
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-4">
          <EditableField campId={camp.id} field="applicationUrl" label="Application URL" value={camp.applicationUrl ?? null} timeline={fieldTimeline.applicationUrl} />
          <EditableField campId={camp.id} field="contactEmail" label="Contact Email" value={camp.contactEmail ?? null} timeline={fieldTimeline.contactEmail} />
          <EditableField campId={camp.id} field="contactPhone" label="Contact Phone" value={camp.contactPhone ?? null} timeline={fieldTimeline.contactPhone} />
          <EditableField campId={camp.id} field="socialLinks" label="Social Links" value={camp.socialLinks ?? null} timeline={fieldTimeline.socialLinks} />
        </dl>
      </div>

      {/* Age groups — editable */}
      <AgeGroupsEditor campId={camp.id} initial={camp.ageGroups}
        isAttested={isAttested('ageGroups')} onAttest={attestProp('ageGroups')} />
      {registrationPrep}
      {registrationEvents}
      </RecordSection>

      <RecordSection id="sessions" title="Sessions">
      {camp.archivedAt && !camp.schedules.length && !camp.pricing.length && (
        <p className="rounded-lg border border-current/15 p-4 text-sm">No sessions or prices are saved for this camp.</p>
      )}
      {(!camp.archivedAt || camp.schedules.length > 0) && (
        <div id="schedules" tabIndex={-1} className="glass-panel scroll-mt-20 p-5 focus:ring-2 focus:ring-pine-500">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <h3 className="font-display font-bold text-bark-600 dark:text-cream-200 text-sm uppercase tracking-wide">
              Schedules ({camp.schedules.length} session{camp.schedules.length !== 1 ? 's' : ''})
            </h3>
            <a href="#verification" className="text-xs underline">Check session requirements</a>
          </div>
          <div className="space-y-1.5">
            {!camp.archivedAt && <SeasonOption campId={camp.id} field="schedules"/>}
            {!camp.archivedAt && camp.schedules.length > 0 &&
              <CareHours campId={camp.id} sessions={camp.schedules} verified={camp.dataConfidence === 'VERIFIED'}/>}
            {camp.schedules.map(s => (
              <div key={s.id} id={'schedule-' + s.id} className="scroll-mt-24 flex flex-wrap items-center gap-3 rounded-lg p-2 text-sm target:ring-2 target:ring-pine-500">
                <span className="text-bark-500 dark:text-cream-400 font-medium w-36 shrink-0">{s.label || 'Session'}</span>
                {sessionAgesLabel(s) && <span className="text-xs font-semibold">{sessionAgesLabel(s)}</span>}
                <span className="text-bark-400 dark:text-bark-300 text-xs">
                  {formatCampDate(s.startDate)}
                  {' → '}
                  {formatCampDate(s.endDate)}
                </span>
                {s.hoursGuide ? <span className="text-sm">AI review of provider hours · {s.hoursObserved} · {s.hoursGuide.note}{' '}
                  <a href={safeExternalHref(s.hoursSource)} target="_blank" rel="noreferrer" className="underline">Source</a>
                  <span className="block text-xs">Changing the name, dates or times removes this guidance.</span>
                </span> : (s.startTime || s.endTime || camp.campType !== 'SLEEPAWAY') &&
                  <span className="text-sm">{s.startTime?.trim() || 'Start missing'} – {s.endTime?.trim() || 'End missing'}</span>}
                {(s.earlyDropOff || s.latePickup) && <span className="text-xs">
                  Care{s.earlyDropOff && ` from ${s.earlyDropOff}`}{s.latePickup && ` until ${s.latePickup}`}
                </span>}
                {!camp.archivedAt && <SeasonOption campId={camp.id} field="schedules" row={s}/>}
              </div>
            ))}
          </div>
        </div>
      )}

      {(!camp.archivedAt || camp.pricing.length > 0) && (
        <div id="pricing" tabIndex={-1} className="glass-panel scroll-mt-20 p-5 focus:ring-2 focus:ring-pine-500">
          <div className="flex items-center justify-between mb-3">
            <h3 className="font-display font-bold text-bark-600 dark:text-cream-200 text-sm uppercase tracking-wide">Pricing</h3>
            {camp.pricing.length > 0 && <AttestInlineButton isAttested={isAttested('pricing')} onAttest={attestProp('pricing')} />}
          </div>
          <div className="space-y-1.5">
            {!camp.archivedAt && <SeasonOption campId={camp.id} field="pricing" sessions={camp.schedules}/>}
            {camp.pricing.map(p => (
              <div key={p.id} className="flex flex-wrap items-center gap-3 text-sm">
                <span className="text-bark-500 dark:text-cream-400 font-medium w-36 shrink-0">{p.label || 'Standard'}</span>
                <span className="text-bark-600 dark:text-cream-200 font-semibold">${p.amount}</span>
                <span className="text-bark-300 text-xs">{p.unit?.replace('_', ' ').toLowerCase()}</span>
                {p.scheduleId && <span className="text-xs">For {camp.schedules.find(s=>s.id===p.scheduleId)?.label || 'linked session'}</span>}
                {!camp.archivedAt && <SeasonOption campId={camp.id} field="pricing" sessions={camp.schedules} row={p}/>}
              </div>
            ))}
          </div>
        </div>
      )}
      {careQuotes}

      </RecordSection>

      <RecordSection id="crawling" title="Crawling">
      <CrawlSource camp={camp} pending={pendingProposals.length} />
      {/* Site hints — managed at provider level if linked */}
      {siteHints && domain && provider?.domain === domain ? (
        <div className="glass-panel p-5">
          <h3 className="font-display font-bold text-bark-600 dark:text-cream-200 text-sm uppercase tracking-wide mb-2">Crawl hints</h3>
          <p className="text-sm text-bark-400 dark:text-bark-300">
            Hints for <span className="font-mono text-xs">{domain}</span> are managed at the provider level.{' '}
            <Link href={`/admin/providers/${provider.id}`} className="underline underline-offset-2 text-pine-600 hover:text-pine-700 dark:text-pine-400">
              Manage via {provider.name} →
            </Link>
          </p>
        </div>
      ) : siteHints && domain ? (
        <SiteHints key={domain} domain={domain} initialHints={siteHints} />
      ) : null}

      </RecordSection>

      <RecordSection id="history" title="History">
      {history}
      {/* Metadata */}
      <div className="glass-panel p-5">
        <h3 className="font-display font-bold text-bark-600 dark:text-cream-200 text-sm uppercase tracking-wide mb-3">Record</h3>
        <dl className="grid grid-cols-2 sm:grid-cols-3 gap-y-3 text-xs">
          {([
            ['ID', camp.id],
            ['Slug', camp.slug],
            ['Community', camp.communitySlug],
            ['Created', recordDate(camp.createdAt)],
            ['Updated', recordDate(camp.updatedAt)],
            ['Last Verified', camp.lastVerifiedAt ? recordDate(camp.lastVerifiedAt) : 'Never'],
          ] as [string, string][]).map(([k, v]) => (
            <div key={k}>
              <dt className="text-bark-300 font-semibold uppercase tracking-wide">{k}</dt>
              <dd className="text-bark-500 dark:text-cream-400 mt-0.5 break-all">{v}</dd>
            </div>
          ))}
        </dl>
      </div>
      </RecordSection>
    </div>
  );
}
