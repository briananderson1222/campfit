// The host owns the brief, evidence, generation, checks and handoff.
type Version = {
  text: string;
  parent: number | null;
  reason: string;
  suggested?: boolean;
  feedback?: { action: 'pass' | 'rewrite'; reason: string };
};

export type Draft = {
  versions: readonly Version[];
  active: number;
  text: string;
  reason: string;
  shortlisted: boolean;
};

export function startDraft(text: string): Draft {
  return {
    versions: [{ text, parent: null, reason: '' }],
    active: 0, text, reason: '', shortlisted: false,
  };
}

type Action =
  | { type: 'edit'; text: string }
  | { type: 'reason'; reason: string }
  | { type: 'suggest'; from: Draft; text: string; reason: string }
  | { type: 'shortlist'; checked: boolean }
  | { type: 'select'; index: number }
  | { type: 'save' | 'pass' | 'rewrite' };

export function revise(draft: Draft, action: Action): Draft {
  const { active, text, versions } = draft;
  const version = versions[active];
  const reason = draft.reason.trim();
  const reset = { ...draft, shortlisted: false };
  switch (action.type) {
    case 'edit': return { ...reset, text: action.text };
    case 'reason': return { ...reset, reason: action.reason };
    case 'suggest':
      if (draft !== action.from || version.feedback || text !== version.text ||
          versions.some(v => v.text === action.text)) return draft;
      return { ...reset, versions: [...versions, {
        text: action.text, reason: action.reason, parent: active, suggested: true,
      }] };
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
      if (!action.checked || !reason || text !== version.text || version.feedback || version.parent === null) return reset;
      return { ...draft, shortlisted: true };
  }
}

// Keep punctuation and whitespace so each side reconstructs the exact text.
export function wordingChanges(before: string, after: string): { remove?: string; add?: string; same?: string }[] {
  const split = (text: string) => text.match(/\s+|[\p{L}\p{N}-]+|[^\s\p{L}\p{N}-]+/gu) ?? [];
  const a = split(before), b = split(after);
  // An imported proposal may exceed the editor limit. Show both in full.
  if (a.length * b.length > 1_000_000) return [{ remove: before }, { add: after }];
  const lengths = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; --i) {
    for (let j = b.length - 1; j >= 0; --j) {
      lengths[i][j] = a[i] === b[j] ? lengths[i + 1][j + 1] + 1 : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
    }
  }
  const parts: { remove?: string; add?: string; same?: string }[] = [];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (a[i] === b[j]) { parts.push({ same: a[i++] }); j++; }
    else if (j === b.length || (i < a.length && lengths[i + 1][j] >= lengths[i][j + 1])) parts.push({ remove: a[i++] });
    else parts.push({ add: b[j++] });
  }
  return parts;
}
