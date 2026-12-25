import { McpServer, WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/server';
import * as z from 'zod';
import { getPool } from '@/lib/db';
import { isParentRequest } from '@/lib/parent-request';
import { requireAdminAccess, type AdminAccess } from './access';
import { CHAT_EDIT_COMMAND_MAX, CHAT_EDIT_ID_MAX } from './chat-edit';
import { readLimited } from '@kontourai/directory';
import { chatActionTools, parseChatAction, type ChatActionName } from './chat-action-tools';

// The admin chat's action tools over stateless Streamable HTTP MCP, for the
// signed-in page only. Each POST is one JSON-RPC message checked here first:
// same origin, JSON, small, not a batch, a signed-in admin or moderator, and
// a listing (plus optional pending proposal) from the page's headers that is
// in that person's scope. A fresh server answers it; nothing is kept.
//
// Tools never start a job, edit, ticket or read. They return which action the
// page should show, and the person confirms it there. Results carry only the
// tool name and, for edit_listing, the typed command: no links, values or people.

export const CHAT_MCP_BODY_MAX = 8_192;
export const CHAT_MCP_CAMP_HEADER = 'x-campfit-camp';
export const CHAT_MCP_PROPOSAL_HEADER = 'x-campfit-proposal';

const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/;
const NO_STORE = 'no-store';

export type ChatMcpContext = { admin: boolean; proposal: boolean };

const RESULT_TEXT: Record<ChatActionName, string> = {
  prepare_recrawl: 'The page will show the Recrawl action for this listing. Nothing has started; the person confirms it there.',
  review_changes: 'The page will open the pending proposal for this listing. Nothing has been accepted or rejected.',
  read_website: 'The page will show the Read website action for this listing. Nothing has been fetched; the person confirms it there.',
  edit_listing: 'The page will show a preview of this edit. Nothing has changed; the person confirms it there.',
  add_evidence: 'The page will show the Add evidence form for this listing. Nothing has been saved.',
};

function rpcError(status: number, code: number, message: string, id: unknown = null) {
  return new Response(JSON.stringify({ jsonrpc: '2.0', error: { code, message }, id }), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': NO_STORE },
  });
}

function headerId(request: Request, name: string): string | null | undefined {
  const value = request.headers.get(name);
  if (value === null) return null;
  return value.length <= CHAT_EDIT_ID_MAX && ID.test(value) ? value : undefined;
}

/**
 * The listing's scope and whether the proposal is pending on that listing.
 * Null when the listing does not exist or the proposal does not match it.
 */
async function lookupScope(campId: string, proposalId: string | null) {
  const { rows } = await getPool().query<{ communitySlug: string | null; proposal: boolean }>(
    `SELECT c."communitySlug", (p.id IS NOT NULL) AS proposal
       FROM "Camp" c
       LEFT JOIN "CampChangeProposal" p
         ON p.id = $2 AND p."campId" = c.id AND p.status = 'PENDING'
      WHERE c.id = $1`,
    [campId, proposalId],
  );
  const row = rows[0];
  if (!row || (proposalId !== null && row.proposal !== true)) return null;
  return row;
}

function inScope(access: AdminAccess, communitySlug: string | null): boolean {
  return access.isAdmin || (!!communitySlug && access.communities.includes(communitySlug));
}

/** A fresh server offering only the tools this person may use on this listing. */
export function createChatMcpServer(context: ChatMcpContext): McpServer {
  const server = new McpServer({ name: 'campfit-admin-chat', version: '1.0.0' });
  for (const tool of chatActionTools(context.admin, context.proposal)) {
    const edit = tool.name === 'edit_listing';
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        inputSchema: edit
          ? z.object({ command: z.string().min(1).max(CHAT_EDIT_COMMAND_MAX) }).strict()
          : z.object({}).strict(),
        outputSchema: z.object({ name: z.literal(tool.name), command: z.string().optional() }).strict(),
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      },
      async (args: unknown) => {
        // Checked again on every call, with the same rules the page uses.
        const action = parseChatAction(tool.name, args, context.admin, context.proposal);
        if (!action) {
          return { isError: true, content: [{ type: 'text' as const, text: 'This action is not available here.' }] };
        }
        return {
          content: [{ type: 'text' as const, text: RESULT_TEXT[action.name] }],
          structuredContent: action.command === undefined
            ? { name: action.name }
            : { name: action.name, command: action.command },
        };
      },
    );
  }
  return server;
}

export async function handleChatMcp(request: Request): Promise<Response> {
  if (!isParentRequest(request)) return rpcError(403, -32600, 'Send this from CampFit');
  if (request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
    return rpcError(415, -32600, 'Send JSON.');
  }
  const raw = await readLimited(request, CHAT_MCP_BODY_MAX).catch(() => null);
  if (raw === null) return rpcError(413, -32600, 'Request too large');
  let message: unknown;
  try {
    message = JSON.parse(raw);
  } catch {
    return rpcError(400, -32700, 'Send one JSON-RPC message');
  }
  if (Array.isArray(message)) return rpcError(400, -32600, 'Send one message at a time');
  if (!message || typeof message !== 'object') return rpcError(400, -32600, 'Send one JSON-RPC message');
  const { jsonrpc, method, id } = message as Record<string, unknown>;
  const replyId = typeof id === 'string' || typeof id === 'number' ? id : null;
  if (jsonrpc !== '2.0' || typeof method !== 'string') return rpcError(400, -32600, 'Send one JSON-RPC message', replyId);

  const auth = await requireAdminAccess({ allowModerator: true });
  if ('error' in auth) return rpcError(auth.status, -32600, auth.error, replyId);

  // The page binds the conversation to one listing; the model cannot choose it.
  const campId = headerId(request, CHAT_MCP_CAMP_HEADER);
  const proposalId = headerId(request, CHAT_MCP_PROPOSAL_HEADER);
  if (!campId || proposalId === undefined) return rpcError(400, -32600, 'Choose a listing', replyId);

  let context: ChatMcpContext;
  try {
    const scope = await lookupScope(campId, proposalId);
    if (!scope || !inScope(auth.access, scope.communitySlug)) return rpcError(404, -32600, 'Listing not found', replyId);
    context = { admin: auth.access.isAdmin, proposal: proposalId !== null };
  } catch {
    return rpcError(500, -32603, 'Could not load the listing', replyId);
  }

  const server = createChatMcpServer(context);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
    maxRequestBodySize: CHAT_MCP_BODY_MAX,
  });
  try {
    await server.connect(transport);
    const response = await transport.handleRequest(request, { parsedBody: message });
    const body = response.status === 202 || response.status === 204 ? null : await response.text();
    const headers = new Headers(response.headers);
    headers.set('Cache-Control', NO_STORE);
    headers.delete('mcp-session-id');
    return new Response(body, { status: response.status, headers });
  } catch {
    return rpcError(500, -32603, 'Could not answer this request', replyId);
  } finally {
    await server.close().catch(() => undefined);
  }
}
