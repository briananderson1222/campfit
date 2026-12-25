import { createHelper, type LookTool } from '@kontourai/directory';
import type { AdminAccess } from './access';
import { CHAT_REPORTS, LISTING_QUERY_MAX } from './chat-reports';
import { TOOL_NAMES, type ChatReport, type ToolName } from './chat-types';

/**
 * CampFit's reports as shared helper tools. @kontourai/directory decides who
 * may use each one and checks what it is given, the same way for the chat,
 * a script or an outside agent. The reports themselves stay in ./chat-tools.
 */
export type ChatHelperContext = {
  access: AdminAccess;
  run: (access: AdminAccess, tool: ToolName, query?: string) => Promise<ChatReport>;
};

const tools = TOOL_NAMES.map((name): LookTool<ChatHelperContext> => ({
  kind: 'look',
  name,
  label: CHAT_REPORTS[name].label,
  about: CHAT_REPORTS[name].about,
  allowed: ({ access }) => !CHAT_REPORTS[name].adminOnly || access.isAdmin,
  ...(name === 'listing'
    ? { input: { query: { type: 'text' as const, about: 'Camp name.', max: LISTING_QUERY_MAX, optional: true } } }
    : {}),
  run: ({ access, run }, input) => run(access, name, typeof input.query === 'string' ? input.query : undefined),
}));

export const chatHelper = createHelper<ChatHelperContext>({ tools });
