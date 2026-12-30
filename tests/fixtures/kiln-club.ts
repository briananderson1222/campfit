import { buildSnapshotSourceRef, sha256Hex, type Snapshot } from '@kontourai/traverse/fetch';

export const current = 'A pottery camp for kids in Denver.';
export const suggestion = 'Wheel throwing and hand-building, ages 9 to 13.';
export const excerpt = 'Campers ages 9 to 13 try wheel throwing and hand-building. Each camper glazes a bowl to take home.';
export const alternative = 'Each camper glazes a bowl to take home. Campers ages 9 to 13 try wheel throwing and hand-building.';
export const changes = { description: { old: current, new: suggestion, excerpt, confidence: 0.9 } };
const body = excerpt + '\nContact fixture@kiln.example for details.';
export const capture: Snapshot = {
  sourceId: 'kiln-club', url: 'https://kiln.example/club', fetchedAt: '2026-09-30T12:00:00.000Z',
  status: 200, contentType: 'text', body, bodyHash: sha256Hex(body),
};
export const snapshotRef = buildSnapshotSourceRef(capture);
