// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { CampStaff } from '@/components/camp-staff';
import { StaffingLeadCard } from '@/components/admin/staffing-lead';
import { familyStaffing, staffingLead, type ReviewedStaffing } from '@/lib/staffing';

afterEach(cleanup);

const today = '2026-12-21';
const camp = { slug: 'trail-day-camp', websiteUrl: 'https://trailcamp.example.org/' };
const record: ReviewedStaffing = {
  slugs: ['trail-day-camp'],
  websiteUrl: 'https://trailcamp.example.org',
  source: 'https://trailcamp.example.org/staff',
  checkedOn: '2026-06-01',
  director: 'Jordan Pellegrino',
  phone: '303-555-0142',
  email: 'camps@trailcamp.example.org',
  ratio: '1:8',
};

it('families see program contacts, ratio and the dated camp source, never the director', () => {
  const { container } = render(<CampStaff staffing={familyStaffing(camp, { records: [record], today })} />);
  expect(screen.getByText('Camp staff')).toBeTruthy();
  expect(screen.getByRole('link', { name: /303-555-0142/ }).getAttribute('href')).toBe('tel:3035550142');
  expect(screen.getByRole('link', { name: /camps@trailcamp/ }).getAttribute('href')).toBe('mailto:camps@trailcamp.example.org');
  expect(screen.getByRole('link', { name: /^trailcamp\.example\.org$/ }).getAttribute('href')).toBe(record.source);
  expect(container.textContent).toContain('Reported by the camp');
  expect(container.textContent).toContain('Jun 1, 2026');
  expect(container.textContent).not.toMatch(/Jordan|Pellegrino/);
});

it('renders nothing without a current record', () => {
  const { container } = render(<CampStaff staffing={familyStaffing(camp, { records: [{ ...record, checkedOn: '2024-01-01' }], today })} />);
  expect(container.innerHTML).toBe('');
});

it('admins add the director with source and excerpt, once', () => {
  const lead = staffingLead(camp, { records: [record], today })!;
  const onAdd = vi.fn();
  render(<StaffingLeadCard lead={lead} people={[]} busy={null} onAdd={onAdd} />);
  fireEvent.click(screen.getByRole('button', { name: 'Add to staff' }));
  expect(onAdd).toHaveBeenCalledWith({
    action: 'confirm_director',
    fullName: 'Jordan Pellegrino',
    sourceUrl: record.source,
    excerpt: lead.excerpt,
  });
  cleanup();
  render(<StaffingLeadCard lead={lead} people={[{ fullName: 'jordan  pellegrino' }]} busy={null} onAdd={onAdd} />);
  expect(screen.queryByRole('button', { name: 'Add to staff' })).toBeNull();
  expect(screen.getByText('On staff')).toBeTruthy();
});

it('a hidden record says why and offers no add', () => {
  const lead = staffingLead(camp, { records: [{ ...record, checkedOn: '2024-01-01' }], today })!;
  render(<StaffingLeadCard lead={lead} people={[]} busy={null} onAdd={vi.fn()} />);
  expect(screen.getByText(/Checked over a year ago/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Add to staff' })).toBeNull();
});
