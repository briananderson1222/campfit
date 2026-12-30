'use client';

import { useEffect, useRef, useState, type Dispatch } from 'react';
import type { ChatModelChoice } from '@/lib/admin/chat-models';
import { rewriteGoals } from '@/lib/admin/rewrite-brief';
import { descriptionIssue } from '@/lib/admin/description-draft';
import type { Draft, revise } from '@/lib/admin/draft-versions';
import type { FieldDiff } from '@/lib/admin/types';

export type RewriteSource = {
  proposalId: string;
  reviewSessionId: string;
  expectedEventCount: number;
  revision: string;
};

export function DescriptionSuggestion({ source, model, draft, dispatch, diff, current }: {
  model: ChatModelChoice;
  source: RewriteSource;
  draft: Draft;
  dispatch: Dispatch<Parameters<typeof revise>[1]>;
  diff: FieldDiff;
  current: unknown;
}) {
  const [goal, setGoal] = useState<string>(rewriteGoals[0]);
  const [request, setRequest] = useState<{ from: Draft; message: string; pending?: boolean }>();
  const running = useRef<AbortController | null>(null);
  const { proposalId, ...review } = source;

  // The parent keys this control by review, model and journal revision.
  // Editing and then undoing still invalidates the outstanding response.
  useEffect(() => () => {
    running.current?.abort();
    running.current = null;
  }, [draft]);

  async function suggest() {
    if (running.current) return;
    const controller = new AbortController();
    running.current = controller;
    const show = (message: string) => setRequest({ from: draft, message });
    setRequest({ from: draft, pending: true, message: 'Writing an alternative…' });
    try {
      const response = await fetch('/api/admin/review/' + encodeURIComponent(proposalId) + '/rewrite', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
        body: JSON.stringify({ ...review, goal, model, parent: draft.text }),
      });
      const text = response.ok ? (await response.json()).text : null;
      if (controller.signal.aborted) return;
      if (response.status === 409) return show('This review or its evidence changed. Reload before continuing.');
      if (response.status === 429) return show('Ask CampFit is at its limit. Try later or edit here.');
      if (response.status === 422 || draft.versions.some(v => v.text === text))
        return show('No distinct wording passed the source checks. Try another focus or edit here.');
      if (typeof text !== 'string' || descriptionIssue(diff, current, text, goal))
        return show('Suggestions are unavailable. You can still edit here.');
      dispatch({ type: 'suggest', from: draft, text, reason: goal });
    } catch {
      if (!controller.signal.aborted) show('Couldn’t get a suggestion. You can still edit here.');
    } finally {
      if (running.current === controller) running.current = null;
    }
  }

  const status = request?.from === draft ? request : null;
  return <div className="rounded-xl border border-cream-400 p-3 space-y-2">
    <label className="block font-medium">AI rewrite focus
      <select className="input-field w-full min-w-0 text-sm font-normal" value={goal} disabled={status?.pending}
        onChange={event => setGoal(event.target.value)}>
        {rewriteGoals.map(label => <option key={label}>{label}</option>)}
      </select>
    </label>
    <p className="admin-text-muted text-xs">Send the quote, V{draft.active + 1} and focus to the selected model once. Your note stays here.</p>
    <button type="button" className="btn-secondary disabled:opacity-50" disabled={status?.pending}
      onClick={suggest}>Suggest rewrite</button>
    {status && <p role="status">{status.message}</p>}
  </div>;
}
