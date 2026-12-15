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

export async function getTrustHistory() {
  const pool = getPool();
  const [attestations, aiActions] = await Promise.all([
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
  return { attestations: attestations.rows, aiActions: aiActions.rows };
}
