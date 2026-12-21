'use server';

import {
  attestUnchanged,
  providerSees,
  parseSeasonInput,
  previewSeason,
  seasonRollout,
  submitSeason,
} from '@/lib/provider-season-repository';
import { account } from '../account';

async function member() {
  if (seasonRollout().mode === 'off') return null;
  const user = await account();
  return user && providerSees(seasonRollout(), user.id) ? { id: user.id, email: user.email } : null;
}

export async function previewSeasonAction(raw: unknown) {
  const user = await member();
  if (!user) return { error: 'Sign in again to preview changes.' } as const;
  const input = parseSeasonInput(raw);
  if ('error' in input) return input;
  return previewSeason(user, input);
}

export async function submitSeasonAction(raw: unknown) {
  const user = await member();
  if (!user) return { error: 'Sign in again to send changes.' } as const;
  const body = (raw ?? {}) as Record<string, unknown>;
  if (body.confirm !== true) return { error: 'Confirm that you represent these programs.' } as const;
  const input = parseSeasonInput(raw);
  if ('error' in input) return input;
  const record = (value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).filter(([, v]) => typeof v === 'string').map(([k, v]) => [k, String(v).slice(0, 1000)]))
      : {};
  try {
    return await submitSeason(user, {
      ...input,
      key: typeof body.key === 'string' ? body.key : '',
      versions: record(body.versions),
      sources: record(body.sources),
    });
  } catch {
    return { error: 'We couldn’t send these changes. Try again; nothing is sent twice.' } as const;
  }
}

export async function confirmUnchangedAction(camp: string, season: number, version: string) {
  const user = await member();
  if (!user || typeof camp !== 'string' || typeof version !== 'string' || !Number.isInteger(season)) return false;
  return attestUnchanged(user, camp, season, version);
}
