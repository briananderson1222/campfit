import { CHAT_EDIT_COMMAND_MAX, parseChatEdit } from './chat-edit';

// The actions the admin chat model may suggest for the listing in view.
// Pure and safe to import from client code: Relay's native tool selection
// and the MCP server (chat-mcp.ts) offer the same tools and read the same
// arguments here. A tool only asks the page to show an action; the person
// confirms it there, through the existing signed-in action routes.
//
// The listing and any pending proposal are bound by the page, never by the
// model. No tool takes an argument except edit_listing's one typed command.

export const CHAT_ACTION_NAMES = [
  'prepare_recrawl',
  'review_changes',
  'read_website',
  'edit_listing',
  'add_evidence',
] as const;
export type ChatActionName = (typeof CHAT_ACTION_NAMES)[number];

export type ChatAction = { name: ChatActionName; command?: string };

export type ChatActionTool = {
  name: ChatActionName;
  description: string;
  inputSchema: Record<string, unknown>;
};

const NO_INPUT = { type: 'object', properties: {}, additionalProperties: false } as const;

const COMMAND_INPUT = {
  type: 'object',
  properties: {
    command: {
      type: 'string',
      minLength: 1,
      maxLength: CHAT_EDIT_COMMAND_MAX,
      description:
        'Exactly one edit, written as "set <field> to <value>", for example "set city to Boulder". ' +
        'Fields: name, description, city, neighborhood, address, ZIP code, registration status, website.',
    },
  },
  required: ['command'],
  additionalProperties: false,
} as const;

const DESCRIPTIONS: Record<ChatActionName, string> = {
  prepare_recrawl:
    'Offer a recrawl of this listing\'s website. Shows the Recrawl action; nothing starts until the person confirms it.',
  review_changes:
    'Open the pending proposal for this listing so the person can review its changes. Nothing is accepted or rejected.',
  read_website:
    'Offer to read this listing\'s website for missing details. Shows the action; nothing is fetched until the person confirms it.',
  edit_listing:
    'Offer one field edit on this listing. Shows a preview; nothing changes until the person confirms it.',
  add_evidence:
    'Offer the form to add a source for this listing. Nothing is saved until the person submits it.',
};

/** Who may be offered each action. Recrawl matches the recrawl route's scope. */
function allowed(name: ChatActionName, admin: boolean, proposal: boolean): boolean {
  if (name === 'prepare_recrawl') return true;
  if (name === 'review_changes') return proposal;
  return admin;
}

/** The tools to offer a person on this listing, in a fixed order. */
export function chatActionTools(admin: boolean, proposal: boolean): ChatActionTool[] {
  return CHAT_ACTION_NAMES.filter(name => allowed(name, admin === true, proposal === true)).map(name => ({
    name,
    description: DESCRIPTIONS[name],
    inputSchema: structuredClone(name === 'edit_listing' ? COMMAND_INPUT : NO_INPUT) as Record<string, unknown>,
  }));
}

function plainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * The action a model chose, or null when the name is unknown, not offered to
 * this person, or the arguments are anything but what the tool takes.
 */
export function parseChatAction(name: unknown, input: unknown, admin: boolean, proposal: boolean): ChatAction | null {
  if (typeof name !== 'string' || !(CHAT_ACTION_NAMES as readonly string[]).includes(name)) return null;
  const action = name as ChatActionName;
  if (!allowed(action, admin === true, proposal === true)) return null;
  const args = input === undefined || input === null ? {} : input;
  if (!plainObject(args)) return null;
  const keys = Object.keys(args);
  if (action !== 'edit_listing') return keys.length === 0 ? { name: action } : null;
  if (keys.length !== 1 || keys[0] !== 'command') return null;
  const command = args.command;
  if (typeof command !== 'string' || !parseChatEdit(command)) return null;
  return { name: action, command: command.trim() };
}
