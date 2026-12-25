/**
 * app/api/assistant-tools/route.ts — CampFit's reports for a staff member's
 * own assistant, over the Model Context Protocol.
 *
 * POST with a key from /admin/assistants. Reports only: nothing here changes,
 * starts or sends anything. Text is redacted as it is for the admin chat's
 * model, so links, emails and phone numbers stay here. It sits outside
 * /api/admin because that path needs a signed-in browser.
 */
import { agentEndpoint } from '@kontourai/directory/mcp';
import { openAgentKey } from '@/lib/admin/agent-keys';
import { projectReport, takeChatRequest } from '@/lib/admin/chat';
import { chatHelper, type ChatHelperContext } from '@/lib/admin/chat-helper';
import { runChatTool } from '@/lib/admin/chat-tools';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const run: ChatHelperContext['run'] = async (access, tool, query) => {
  const { title, summary, metrics, rows } = projectReport(tool, await runChatTool(access, tool, query));
  return { summary, card: { title, metrics, rows } };
};

export const POST = agentEndpoint<ChatHelperContext>({
  name: 'campfit-staff',
  title: 'CampFit, staff reports',
  helper: chatHelper,
  async open(key) {
    const found = await openAgentKey(key);
    return found && { id: found.id, context: { access: found.access, run } };
  },
  allow: async (id) => takeChatRequest('key:' + id).ok,
  // Every tool is a report, so nothing ever waits to be confirmed.
  confirmAt: () => '/admin',
});
