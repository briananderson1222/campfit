// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { TrustBadge } from '@/components/trust-badge';

it('shows only a dated verified rollup and preserves a separate field receipt', () => {
  const camp = { dataConfidence: 'VERIFIED' as const, lastVerifiedAt: '2026-12-01T00:00:00Z' };
  const { container, rerender } = render(<TrustBadge camp={camp} />);
  expect(container.textContent).toBe('Verified Dec 2026');
  rerender(<TrustBadge camp={camp} display={{
    evidenceState: 'stale_unresolvable', trustOrigin: 'crawl', label: 'Check source', accessibleName: 'Check source',
  }} />);
  expect(container.textContent).toBe('Check source');
  rerender(<TrustBadge camp={{ ...camp, dataConfidence: 'STALE' }} />);
  expect(container.textContent).toBe('Unverified');
  rerender(<TrustBadge camp={{ ...camp, lastVerifiedAt: null }} variant="dot" />);
  expect(container.querySelector('[data-trust]')?.getAttribute('data-trust')).toBe('unverified');
});
