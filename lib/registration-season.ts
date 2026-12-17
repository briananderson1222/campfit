import { denverDate, primaryCampType, type Camp } from './types';

type Program = Pick<Camp, 'campType' | 'campTypes'>;

// Keep in step with registration_season() in migration 043.
const schoolYear = (camp: Program) => ['WINTER_BREAK', 'SCHOOL_BREAK'].includes(primaryCampType(camp));

/**
 * The season a day belongs to, named for the year it ends in. Summer
 * programs run September through August. School-break programs follow the
 * school year and turn over in June.
 */
export function registrationSeason(day: string, camp: Program): number {
  const [year, month] = day.split('-').map(Number);
  return year + (month >= (schoolYear(camp) ? 6 : 9) ? 1 : 0);
}

export function registrationSeasonLabel(season: number, camp: Program) {
  return schoolYear(camp) ? `${season - 1}–${String(season).slice(-2)} school year` : `Summer ${season}`;
}

/** The seasons staff may record: last, current and next. */
export function registrationSeasonChoices(camp: Program, now = new Date()) {
  const current = registrationSeason(denverDate(now), camp);
  return [current - 1, current, current + 1].map(season => ({ season, label: registrationSeasonLabel(season, camp) }));
}

export function registrationSeasonInput(value: unknown): number | null | undefined {
  if (value == null || value === '') return null;
  const season = typeof value === 'string' && /^\d{4}$/.test(value) ? Number(value) : value;
  return typeof season === 'number' && Number.isInteger(season) && season >= 2020 && season <= 2100 ? season : undefined;
}
