// One in-memory branch per saved wording. Only the selected text and reason
// leave the editor. The host owns the brief, evidence, checks and handoff.
type Version = {
  text: string;
  parent: number | null;
  reason: string;
  feedback?: { action: 'pass' | 'rewrite'; reason: string };
};

export type Draft = {
  versions: readonly Version[];
  active: number;
  text: string;
  reason: string;
  checked: boolean;
  shortlisted: boolean;
};

export function startDraft(text: string): Draft {
  return {
    versions: [{ text, parent: null, reason: '' }],
    active: 0, text, reason: '', checked: false, shortlisted: false,
  };
}

type Action =
  | { type: 'edit'; text: string }
  | { type: 'reason'; reason: string }
  | { type: 'check'; checked: boolean }
  | { type: 'select'; index: number }
  | { type: 'save' | 'pass' | 'rewrite' | 'shortlist' };

export function revise(draft: Draft, action: Action): Draft {
  const { active, text, versions, checked } = draft;
  const version = versions[active];
  const reason = draft.reason.trim();
  const reset = { ...draft, checked: false, shortlisted: false };
  switch (action.type) {
    case 'edit': return { ...reset, text: action.text };
    case 'reason': return { ...reset, reason: action.reason };
    case 'check': return { ...reset, checked: action.checked };
    case 'select': {
      const next = versions[action.index];
      if (!next || text !== version.text) return draft;
      return { ...reset, active: action.index, text: next.text, reason: next.reason };
    }
    case 'save':
      if (!reason || !text.trim() || text === version.text) return draft;
      return { ...reset, versions: [...versions, { text, reason, parent: active }], active: versions.length };
    case 'pass':
    case 'rewrite': {
      const feedback = { action: action.type, reason };
      if (!reason || text !== version.text || version.feedback) return draft;
      return {
        ...reset, reason: '',
        versions: versions.map((v, i) => i === active
          ? { ...v, feedback } : v),
      };
    }
    case 'shortlist':
      if (!checked || !reason || text !== version.text || version.feedback || version.parent === null) return draft;
      return { ...draft, shortlisted: true };
  }
}
