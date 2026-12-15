import { getPool } from '@/lib/db';

interface RecordRef {
  id: string;
  entityId: string;
  entityType: string;
  status: string;
}

interface Attestation extends RecordRef {
  name: string | null;
  fieldKey: string;
  approvedBy: string | null;
  invalidationReason: string | null;
}

interface Action extends Omit<RecordRef, 'entityId' | 'entityType'> {
  entityId: string | null;
  entityType: string | null;
  action: string;
  capability: string;
  input: unknown;
  output: unknown;
  error: unknown;
}

interface Flag extends RecordRef {
  name: string | null;
  comment: string;
  createdAt: Date;
  total: number;
  openCount: number;
}

export const flagsPerPage = 25;

export async function getTrustDashboard(flagPage = 1): Promise<{
  flags: Flag[];
  attestations: Attestation[];
  aiActions: Action[];
}> {
  const pool = getPool();
  const [flags, attestations, aiActions] = await Promise.all([
    pool.query<Flag>(`
      SELECT f.id, f."entityId", f."entityType", f.status, f.comment, f."createdAt",
        COALESCE(c.name, p.name, person."fullName") AS name, count(*) OVER()::int AS total,
        (count(*) FILTER (WHERE f.status='OPEN') OVER())::int AS "openCount"
      FROM "ReviewFlag" f
      LEFT JOIN "Camp" c ON f."entityType"='CAMP' AND c.id=f."entityId"
      LEFT JOIN "Provider" p ON f."entityType"='PROVIDER' AND p.id=f."entityId"
      LEFT JOIN "Person" person ON f."entityType"='PERSON' AND person.id=f."entityId"
      ORDER BY (f.status='OPEN') DESC, f."createdAt" DESC, f.id
      LIMIT $1 OFFSET $2`, [flagsPerPage, (flagPage - 1) * flagsPerPage]),
    pool.query<Attestation>(`
      SELECT a.id, a."entityId", a."entityType", a.status, a."fieldKey", a."approvedBy",
        a."invalidationReason", COALESCE(c.name, p.name, person."fullName") AS name
      FROM "FieldAttestation" a
      LEFT JOIN "Camp" c ON a."entityType"='CAMP' AND c.id=a."entityId"
      LEFT JOIN "Provider" p ON a."entityType"='PROVIDER' AND p.id=a."entityId"
      LEFT JOIN "Person" person ON a."entityType"='PERSON' AND person.id=a."entityId"
      ORDER BY a."createdAt" DESC, a.id LIMIT 50`),
    pool.query<Action>(`SELECT * FROM "AiActionLog" ORDER BY "createdAt" DESC LIMIT 50`),
  ]);
  return { flags: flags.rows, attestations: attestations.rows, aiActions: aiActions.rows };
}
