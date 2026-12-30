'use client';

import { useReducer, useRef } from 'react';
import { useAdminChat } from './admin-chat';
import { CampAbout } from '@/components/camp-about';
import { CHAT_EDIT_MAX } from '@/lib/admin/chat-edit';
import { descriptionIssue, reasonLimit, unknownDetails } from '@/lib/admin/description-draft';
import { DescriptionSuggestion, type RewriteSource } from './description-suggestion';
import { supportedWording } from '@/lib/admin/rewrite-brief';
import { revise, startDraft, wordingChanges } from '@/lib/admin/draft-versions';
import type { FieldDiff } from '@/lib/admin/types';

function Changes({ parent, index, before, after }: { parent: number; index: number; before: string; after: string }) {
  const parts = wordingChanges(before, after);
  return <div className="space-y-1 whitespace-pre-wrap">
    <p><strong>V{parent + 1}</strong> · {parts.map((part, i) => part.remove
      ? <del key={i} className="bg-red-50 text-red-950">{part.remove}</del> : part.same)}</p>
    <p><strong>V{index + 1}</strong> · {parts.map((part, i) => part.add
      ? <ins key={i} className="bg-green-100 text-green-950">{part.add}</ins> : part.same)}</p>
  </div>;
}

export function DescriptionDraft({ campName, current, diff, rewrite, close, choose }: {
  rewrite?: RewriteSource;
  campName: string;
  current: unknown;
  diff: FieldDiff & { new: string };
  close: () => void;
  choose: (text: string, reason: string) => void;
}) {
  const model = useAdminChat()?.model;
  const [draft, dispatch] = useReducer(revise, diff.new, startDraft);
  const { versions, active, text, shortlisted } = draft;
  const version = versions[active];
  const latest = versions[versions.length - 1];
  const dirty = text !== version.text;
  const reason = draft.reason.trim();
  const issue = descriptionIssue(diff, current, text, reason);
  const unknowns = unknownDetails(diff.excerpt ?? '');
  const editor = useRef<HTMLTextAreaElement>(null);
  const canChoose = !dirty && !version.feedback && version.parent !== null && !issue;

  return (
    <section aria-label="Draft description" className="space-y-3 border-t border-cream-400 pt-3">
      <div className="flex items-center justify-between gap-2">
        <h4 className="font-bold">Write for families</h4>
        <button type="button" className="underline min-h-10" onClick={close}>Discard drafts</button>
      </div>
      <p>Describe what campers do. Check each claim against the quote above and leave uncertain details out.</p>
      {unknowns.length > 0 && <p className="rounded-lg p-2 bg-amber-50 text-amber-950">
        <strong>Unclear from the quote</strong> · {unknowns.join(', ')}
      </p>}
      <p className="text-xs admin-text-muted">Drafts disappear when you leave or reload. {rewrite && 'Only Suggest rewrite calls AI.'}</p>
      <div className="flex flex-wrap gap-2">
        {versions.map((v, index) => (
          <button type="button" key={index} disabled={dirty} aria-pressed={index === active}
            className="admin-chip rounded-xl px-3 min-h-10 aria-pressed:ring-2 aria-pressed:ring-pine-500 disabled:opacity-60"
            onClick={() => dispatch({ type: 'select', index })}>
            {index === 0 ? 'Suggestion' : `V${index + 1} from V${v.parent! + 1}`}
            {v.suggested && ' · AI'}
            {v.feedback?.action === 'pass' ? ' · Passed' : v.feedback ? ' · Rewrite' : ''}
          </button>
        ))}
      </div>
      {!dirty && latest.suggested && latest.parent === active && !latest.feedback && (
        <div role="status" className="border-l-2 border-pine-400 pl-3 space-y-1">
          <strong>AI suggestion · Select V{versions.length} above to preview</strong>
          <Changes parent={active} index={versions.length - 1} before={text} after={latest.text} />
        </div>
      )}
      {version.feedback && <p role="status" className="border-l-2 border-pine-400 pl-3">
        <strong>{version.feedback.action === 'pass' ? 'Passed' : 'Rewrite requested'}</strong> · {version.feedback.reason}
        {version.feedback.action === 'rewrite' && ' Write the next version below.'}
      </p>}
      {version.parent !== null && <div className="space-y-1">
        <Changes parent={version.parent} index={active} before={versions[version.parent].text} after={version.text} />
        <p className="text-xs">V{active + 1} · {version.reason}</p>
      </div>}
      {rewrite && model && !dirty && !version.feedback && !shortlisted && supportedWording(diff.excerpt ?? '', text) &&
        <DescriptionSuggestion key={rewrite.reviewSessionId + ':' + rewrite.expectedEventCount + ':' + model} model={model}
          source={rewrite} draft={draft} dispatch={dispatch} diff={diff} current={current} />}
      <label className="block font-medium">Family description
        <textarea ref={editor} value={text} rows={4} maxLength={CHAT_EDIT_MAX.description}
          className="input-field w-full mt-1 text-base font-normal"
          onChange={e => dispatch({ type: 'edit', text: e.target.value })} />
      </label>
      <label className="block font-medium">Reason or rewrite request
        <textarea value={draft.reason} rows={2} maxLength={reasonLimit}
          className="input-field w-full mt-1 text-base font-normal"
          placeholder="What should change and why?"
          onChange={e => dispatch({ type: 'reason', reason: e.target.value })} />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        {dirty ? <>
          <button type="button" className="btn-secondary disabled:opacity-50" disabled={!reason || !text.trim()}
            onClick={() => dispatch({ type: 'save' })}>Save version</button>
          <button type="button" className="min-h-10 underline"
            onClick={() => dispatch({ type: 'edit', text: version.text })}>Undo typing</button>
        </> : !version.feedback && <>
          <button type="button" className="btn-secondary disabled:opacity-50" disabled={!reason}
            onClick={() => { dispatch({ type: 'rewrite' }); editor.current?.focus(); }}>Request rewrite</button>
          <button type="button" className="min-h-10 underline px-3 disabled:opacity-50" disabled={!reason}
            onClick={() => dispatch({ type: 'pass' })}>Pass</button>
        </>}
      </div>
      <div aria-label="Family preview" role="region" className="admin-surface-raised rounded-xl border border-cream-400 p-3">
        <p className="text-xs mb-2 admin-text-muted">Family preview · {campName}</p>
        <CampAbout description={text} />
      </div>
      {issue && (dirty || active > 0) && <p role="status" className="font-medium">{issue}</p>}
      {canChoose && <>
        <label className="flex gap-2 items-start">
          <input className="mt-1" type="checkbox" checked={shortlisted}
            onChange={e => dispatch({ type: 'shortlist', checked: e.target.checked })} />
          I checked the preview against the provider and left unknown details out. Shortlist V{active + 1}.
        </label>
        {shortlisted && (
          <div className="space-y-2">
            <p>Shortlisted V{active + 1}. Only this wording and reason go to Survey. Apply separately to change the listing. Verification stays separate.</p>
            <button type="button" className="btn-primary" onClick={() => choose(text, reason)}>Use correction</button>
          </div>
        )}
      </>}
    </section>
  );
}
