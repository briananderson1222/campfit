import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const access = vi.hoisted(() => ({ result: { error: 'Unauthorized', status: 401 } as unknown }));
vi.mock('@/lib/admin/access', () => ({ requireAdminAccess: vi.fn(async () => access.result) }));
vi.mock('@/lib/listing-images', () => ({
  listingPictures: vi.fn(async () => ({ camp: [{ url: 'https://zoo.example/share.jpg', alt: 'Giraffes' }] })),
}));

import { listingPicturesForEveryone } from '@/lib/listing-pictures-audience';
import { GET } from '@/app/api/listing-pictures/route';

describe('listing pictures switch', () => {
  it('is admins only unless set to everyone', () => {
    expect(listingPicturesForEveryone(undefined)).toBe(false);
    expect(listingPicturesForEveryone('admins')).toBe(false);
    expect(listingPicturesForEveryone('1')).toBe(false);
    expect(listingPicturesForEveryone(' Everyone ')).toBe(true);
  });
});

describe('GET /api/listing-pictures', () => {
  beforeEach(() => vi.stubEnv('NEXT_PUBLIC_LISTING_PICTURES', ''));
  afterEach(() => vi.unstubAllEnvs());

  it('answers families and moderators with no pictures while the switch is off', async () => {
    access.result = { error: 'Unauthorized', status: 401 };
    let response = await GET();
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ pictures: {} });
    access.result = { error: 'Forbidden', status: 403 };
    response = await GET();
    expect(response.status).toBe(403);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  });

  it('gives admins the pictures, never from a shared cache', async () => {
    access.result = { access: { isAdmin: true } };
    const response = await GET();
    expect(await response.json()).toEqual({
      pictures: { camp: [{ url: 'https://zoo.example/share.jpg', alt: 'Giraffes' }] }, everyone: false });
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  });

  it('gives everyone the pictures once switched on', async () => {
    vi.stubEnv('NEXT_PUBLIC_LISTING_PICTURES', 'everyone');
    access.result = { error: 'Unauthorized', status: 401 };
    const response = await GET();
    expect(response.status).toBe(200);
    expect((await response.json()).everyone).toBe(true);
  });
});
