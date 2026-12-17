import { handleChatMcp } from '@/lib/admin/chat-mcp';

export const dynamic = 'force-dynamic';

const NOT_ALLOWED = { status: 405, headers: { Allow: 'POST', 'Cache-Control': 'no-store' } };

// The admin chat's action tools as a stateless MCP server: one JSON-RPC
// message per POST, no sessions and no event stream (lib/admin/chat-mcp.ts).
export async function POST(request: Request) {
  return handleChatMcp(request);
}

export async function GET() {
  return new Response(null, NOT_ALLOWED);
}

export async function DELETE() {
  return new Response(null, NOT_ALLOWED);
}
