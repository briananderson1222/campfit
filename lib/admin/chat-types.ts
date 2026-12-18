/**
 * Shared contract for the admin operations chat (`/api/admin/chat`).
 *
 * The chat only ever reads one allowlisted live report per turn. A report's
 * card is rendered as evidence next to the reply; its links come from the
 * report, never from the model.
 */
import type { ChatModelChoice } from './chat-models';
import type { ChatPageKey } from './chat-page';

export const TOOL_NAMES = ['health', 'work', 'failures', 'reviews', 'coverage', 'links', 'usage', 'listing'] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

export type ChatCard = {
  title: string;
  metrics?: { label: string; value: string }[];
  rows?: { title: string; detail: string; href?: string; campId?: string }[];
  link?: { label: string; href: string };
};

export type ChatReport = { summary: string; card: ChatCard };

/**
 * An action the page offers after a reply. The chat never performs it: the
 * person checks it and confirms on the page, through the normal staff route.
 * `add_links` hands the links in the message to link intake.
 */
export type ChatOffer = { name: 'add_links'; links: string[] };

export type ChatResponse = {
  reply: string;
  mode: 'model' | 'tools';
  model?: string;
  tool: ToolName;
  card: ChatCard;
  offer?: ChatOffer;
};

export type ChatHistoryEntry = { role: 'user' | 'assistant'; content: string };

export type { ChatModelChoice };

export type ChatRequest = {
  message: string;
  history?: ChatHistoryEntry[];
  model?: ChatModelChoice;
  tool?: ToolName;
  query?: string;
  /**
   * The admin page the chat is open on: a key from `chatPageForPath()` in
   * ./chat-page, never a URL. Unknown keys are rejected. Omit on the Work page.
   */
  page?: ChatPageKey;
};

/** GET /api/admin/chat. Model labels only; `retry` is omitted when identical to `standard`. */
export type ChatAvailability = { available: boolean; standard: string; retry?: string };

export function isToolName(value: unknown): value is ToolName {
  return typeof value === 'string' && (TOOL_NAMES as readonly string[]).includes(value);
}
