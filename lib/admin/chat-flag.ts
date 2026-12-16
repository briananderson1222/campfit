import type { Pool } from 'pg';
import { getPool } from '@/lib/db';
import { ACTIVE_CAMP_SQL } from '@/lib/public-camp';

// A staff flag raised from the admin chat. Only an explicit, confirmed
// request from a site admin reaches this module. The flag text is stored on
// the ReviewFlag alone. The audit log records who, when and which listing,
// never the chat or the comment.

export const CHAT_FLAG_ACTION = 'chat_flag_camp';
export const COMMENT_MIN = 3;
export const COMMENT_MAX = 1000;
export const CAMP_ID_MAX = 128;
/** A repeat of the same open flag by the same person inside this window is a double submit. */
export const DUPLICATE_WINDOW_MINUTES = 10;

export type ChatFlagInput = { campId: string; comment: string };

const CAMP_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/;
// Control characters other than tab and newline, and bidirectional overrides.
const UNSAFE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;

export function parseChatFlag(body: unknown): { input: ChatFlagInput } | { error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Send a JSON object' };
  const { campId, comment, confirmed } = body as Record<string, unknown>;
  if (confirmed !== true) return { error: 'Confirm the flag before sending it' };
  if (typeof campId !== 'string' || !campId || campId.length > CAMP_ID_MAX || !CAMP_ID.test(campId))
    return { error: 'Choose a listing to flag' };
  if (typeof comment !== 'string') return { error: 'Add a comment for the flag' };
  const text = comment.replace(/\r\n?/g, '\n').trim();
  if (text.length < COMMENT_MIN) return { error: `Write at least ${COMMENT_MIN} characters` };
  if (text.length > COMMENT_MAX) return { error: `Keep the comment under ${COMMENT_MAX} characters` };
  if (UNSAFE.test(text)) return { error: 'Remove control characters from the comment' };
  return { input: { campId, comment: text } };
}

export type ChatFlagResult = { status: 'created'; flagId: string } | { status: 'duplicate'; flagId: string } | { status: 'missing' };

export async function createChatFlag(
  input: ChatFlagInput,
  actor: string,
  db: Pick<Pool, 'connect'> = getPool(),
): Promise<ChatFlagResult> {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    // The listing must still be active. The row lock serializes concurrent
    // submits for the same listing so the duplicate check below is exact.
    const camp = await client.query<{ id: string }>(
      `SELECT c.id FROM "Camp" c WHERE c.id = $1 AND ${ACTIVE_CAMP_SQL} FOR NO KEY UPDATE OF c`,
      [input.campId],
    );
    if (!camp.rows[0]) {
      await client.query('ROLLBACK');
      return { status: 'missing' };
    }
    const existing = await client.query<{ id: string }>(
      `SELECT id FROM "ReviewFlag"
       WHERE "entityType" = 'CAMP' AND "entityId" = $1 AND "createdBy" = $2 AND comment = $3
         AND status = 'OPEN' AND "createdAt" >= now() - make_interval(mins => $4)
       ORDER BY "createdAt" DESC LIMIT 1`,
      [input.campId, actor, input.comment, DUPLICATE_WINDOW_MINUTES],
    );
    if (existing.rows[0]) {
      await client.query('ROLLBACK');
      return { status: 'duplicate', flagId: existing.rows[0].id };
    }
    const flag = await client.query<{ id: string }>(
      `INSERT INTO "ReviewFlag" ("entityType", "entityId", comment, "createdBy")
       VALUES ('CAMP', $1, $2, $3) RETURNING id`,
      [input.campId, input.comment, actor],
    );
    const flagId = flag.rows[0].id;
    await client.query(
      `INSERT INTO "AiActionLog"
         (capability, action, "entityType", "entityId", status, "requestedBy", "confirmedBy",
          "requiresConfirmation", input, output, "completedAt")
       VALUES ('WRITE', $1, 'CAMP', $2, 'COMPLETED', $3, $3, true, $4, $5, now())`,
      [CHAT_FLAG_ACTION, input.campId, actor, JSON.stringify({ source: 'admin-chat' }), JSON.stringify({ flagId })],
    );
    await client.query('COMMIT');
    return { status: 'created', flagId };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
