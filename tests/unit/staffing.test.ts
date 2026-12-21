import { describe, expect, it } from 'vitest';
import { familyStaffing, parseStaffing, reviewStaffing, staffingLead, type ReviewedStaffing } from '@/lib/staffing';

const today = '2026-12-21';
const camp = { slug: 'trail-day-camp', websiteUrl: 'https://www.trailcamp.example.org/summer/' };
const base: ReviewedStaffing = {
  slugs: ['trail-day-camp', 'trail-teen-camp'],
  websiteUrl: 'https://www.trailcamp.example.org/summer',
  source: 'https://www.trailcamp.example.org/summer/staff',
  checkedOn: '2026-06-01',
  director: 'Jordan Pellegrino',
  phone: '(303) 555-0142',
  email: 'camps@trailcamp.example.org',
  ratio: '1 counselor for every 8 campers',
  qualifications: 'All counselors hold CPR and first aid certification',
};
const opts = (records: ReviewedStaffing[]) => ({ records, today });

describe('reviewStaffing', () => {
  it('matches on the exact slug and the same website page', () => {
    expect(reviewStaffing(camp, opts([base]))?.status).toBe('ok');
    expect(reviewStaffing({ ...camp, slug: 'trail-day' }, opts([base]))).toBeNull();
    expect(reviewStaffing({ ...camp, websiteUrl: 'https://www.trailcamp.example.org/' }, opts([base]))?.status).toBe('website');
    expect(reviewStaffing({ ...camp, websiteUrl: 'http://www.trailcamp.example.org/summer' }, opts([base]))?.status).toBe('website');
    expect(reviewStaffing({ ...camp, websiteUrl: null }, opts([base]))?.status).toBe('website');
  });

  it('needs an https source on the camp site', () => {
    expect(reviewStaffing(camp, opts([{ ...base, source: 'http://www.trailcamp.example.org/staff' }]))?.status).toBe('source');
    expect(reviewStaffing(camp, opts([{ ...base, source: 'https://reviews.example.net/trail' }]))?.status).toBe('source');
    expect(reviewStaffing(camp, opts([{ ...base, source: 'https://trailcamp.example.org.evil.test/x' }]))?.status).toBe('source');
    expect(reviewStaffing(camp, opts([{ ...base, source: 'https://help.trailcamp.example.org/staff' }]))?.status).toBe('ok');
  });

  it('drops future, invalid and year-old checks', () => {
    expect(reviewStaffing(camp, opts([{ ...base, checkedOn: '2026-12-22' }]))?.status).toBe('date');
    expect(reviewStaffing(camp, opts([{ ...base, checkedOn: '2026-02-30' }]))?.status).toBe('date');
    expect(reviewStaffing(camp, opts([{ ...base, checkedOn: '2025-12-21' }]))?.status).toBe('ok');
    expect(reviewStaffing(camp, opts([{ ...base, checkedOn: '2025-12-20' }]))?.status).toBe('stale');
  });

  it('prefers a current record, then the latest check', () => {
    const stale = { ...base, checkedOn: '2024-01-01', director: 'Old Lead' };
    const older = { ...base, checkedOn: '2026-01-05', director: 'Avery Older' };
    expect(reviewStaffing(camp, opts([stale, older, base]))?.record.director).toBe('Jordan Pellegrino');
    expect(reviewStaffing(camp, opts([stale]))?.status).toBe('stale');
  });

  it('skips malformed hand edits and keeps the rest', () => {
    const parsed = parseStaffing([null, { slugs: [] }, { ...base, slugs: 'trail-day-camp' }, { ...base, ratio: 42 }]);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].ratio).toBeUndefined();
    expect(parseStaffing({})).toEqual([]);
  });
});

describe('familyStaffing', () => {
  it('never carries the director name', () => {
    const family = familyStaffing(camp, opts([base]));
    expect(family).toEqual({
      phone: '(303) 555-0142',
      email: 'camps@trailcamp.example.org',
      ratio: '1 counselor for every 8 campers',
      qualifications: 'All counselors hold CPR and first aid certification',
      source: base.source,
      checkedOn: '2026-06-01',
    });
    expect(JSON.stringify(family)).not.toMatch(/Jordan|Pellegrino/i);
  });

  it('keeps program inboxes on the camp domain only and drops text naming the director', () => {
    const family = familyStaffing(camp, opts([{
      ...base,
      email: 'jpellegrino@trailcamp.example.org',
      qualifications: 'Director Jordan Pellegrino is a licensed teacher',
    }]));
    expect(family?.email).toBeUndefined();
    expect(family?.qualifications).toBeUndefined();
    expect(familyStaffing(camp, opts([{ ...base, email: 'camps@gmail.example.com' }]))?.email).toBeUndefined();
    expect(familyStaffing(camp, opts([{ ...base, phone: '555-01' }]))?.phone).toBeUndefined();
    expect(JSON.stringify(family)).not.toMatch(/Jordan|Pellegrino/i);
  });

  it('shows nothing for a director-only, stale or mismatched record', () => {
    expect(familyStaffing(camp, opts([{ slugs: base.slugs, websiteUrl: base.websiteUrl, source: base.source, checkedOn: base.checkedOn, director: 'Jordan Pellegrino' }]))).toBeNull();
    expect(familyStaffing(camp, opts([{ ...base, checkedOn: '2024-06-01' }]))).toBeNull();
    expect(familyStaffing({ ...camp, slug: 'other' }, opts([base]))).toBeNull();
  });
});

describe('staffingLead', () => {
  it('gives admins the director with a source excerpt', () => {
    const lead = staffingLead(camp, opts([base]));
    expect(lead).toMatchObject({ status: 'ok', director: 'Jordan Pellegrino', source: base.source });
    expect(lead?.excerpt).toContain('Director: Jordan Pellegrino');
    expect(lead?.excerpt).toContain('2026-06-01');
    expect(staffingLead(camp, opts([{ ...base, checkedOn: '2024-06-01' }]))?.status).toBe('stale');
  });
});
