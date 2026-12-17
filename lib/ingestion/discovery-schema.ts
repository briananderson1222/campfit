import type { TargetFieldSchema } from "@kontourai/traverse";

export const DISCOVERY_ITEMS_PREFIX = "items[].";

export const DISCOVERY_TARGET_SCHEMA: TargetFieldSchema[] = [
  {
    path: "items[].name",
    type: "string",
    required: true,
    description: "One distinct camp program name, never the page or provider title.",
  },
  {
    path: "items[].detailUrl",
    type: "string",
    description: "The program's own detail/info link visible in Markdown as [label](href), never a registration URL.",
  },
  {
    path: "items[].snippet",
    type: "string",
    description: "A short verbatim description of this program from the listing, never a generated summary.",
  },
];

export const DISCOVERY_FIELD_HINTS: Record<string, string> = {
  "items[].name": "Keep fieldPath exactly as declared. Give each program its own pathIndices value, such as [0] or [1]. Repeat it on that program’s detailUrl and snippet. Do not split sessions or weeks of one program.",
  "items[].detailUrl": "Use only a grounded href from the same program's Markdown link excerpt. Exclude register/enroll/application links.",
  "items[].snippet": "Copy listing text verbatim. Omit this field when no short descriptive excerpt exists.",
};

/**
 * Staff link intake reads a page a person chose, so it also asks what kind of
 * page it is. A page about one camp names that camp; a listing names each camp
 * a family signs up for separately. Sessions, weeks and themes are neither.
 */
export const INTAKE_TARGET_SCHEMA: TargetFieldSchema[] = [
  {
    path: "providerName",
    type: "string",
    description: "The organization that runs the camps on this page, exactly as the page writes it. Not a camp name, slogan or page title.",
  },
  {
    path: "campName",
    type: "string",
    description: "Only when the whole page is about ONE camp: that camp's name exactly as the page writes it. Omit when the page lists several camps that families sign up for separately.",
  },
  {
    path: "items[].name",
    type: "string",
    required: true,
    description: "One camp that families sign up for separately from the others on this page, exactly as written. Never a session, week, weekly theme, age or grade division, activity, curriculum module, staff or alumni story, or the page title.",
  },
  {
    path: "items[].detailUrl",
    type: "string",
    description: "That camp's own detail/info link visible in Markdown as [label](href), never a registration URL.",
  },
];

export const INTAKE_FIELD_HINTS: Record<string, string> = {
  providerName: "Copy the organization's name from the page. Omit it when the page does not say who runs the camp.",
  campName: "A page about one camp usually lists that camp's sessions, dates, themes, age groups or activities. Those belong to the one camp: give campName and no items. Give items only when the page lists two or more different camps.",
  "items[].name": "Keep fieldPath exactly as declared. Give each camp its own pathIndices value, such as [0] or [1], and repeat it on that camp's detailUrl. List every separate camp on the page, including ones that are full or not enrolling. Do not list sessions, weeks, themes or age divisions of one camp.",
  "items[].detailUrl": "Use only a grounded href from the same camp's Markdown link excerpt. Exclude register/enroll/application links.",
};
