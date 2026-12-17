import { parseChatAction, type ChatAction } from './chat-action-tools';

// Stateless JSON transport. The signed-in page supplies the target, never
// the model. Only the exact action requested may return to the UI.
export async function prepareChatAction(
  action: ChatAction, campId: string, proposalId: string | undefined, admin: boolean, signal: AbortSignal,
): Promise<ChatAction> {
  const version = '2025-11-25';
  const args = action.command === undefined ? {} : { command: action.command };
  const request = parseChatAction(action.name, args, admin, !!proposalId);
  if (!request) throw new Error('Unknown action');
  const response = await fetch('/api/admin/chat/mcp', {
    method: 'POST', credentials: 'same-origin', cache: 'no-store', signal, redirect: 'error',
    headers: {
      'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': version,
      'X-CampFit-Camp': campId,
      ...(proposalId ? { 'X-CampFit-Proposal': proposalId } : {}),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: request.name, arguments: args } }),
  });
  const body = response.ok ? await response.json() : null;
  const result = body?.result?.structuredContent;
  if (body?.jsonrpc !== '2.0' || body.id !== 1 || body.error || body.result?.isError ||
      result?.name !== request.name || result.command !== request.command) {
    throw new Error('Action unavailable');
  }
  return request;
}
