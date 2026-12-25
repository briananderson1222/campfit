import { similarity } from '@kontourai/directory';

const plain = (name: string) => name.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();

/** How alike two camp names are, from 0 to 1, ignoring case and punctuation. The one score every discovery path uses. */
export const nameSimilarity = (a: string, b: string) => similarity(plain(a), plain(b));
