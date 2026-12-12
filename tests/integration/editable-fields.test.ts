// The admin and assistant routes use the repositories’ editable fields.
// Verification status is derived from evidence and cannot be set by either editor.
import { describe, expect, it } from "vitest";
import { ADMIN_CAMP_EDITABLE_FIELDS as EDITABLE_FIELDS } from "@/lib/admin/camp-repository";
import { ASSISTANT_CAMP_UPDATE_FIELDS as CAMP_UPDATE_FIELDS } from "@/lib/admin/entity-admin-repository";

describe("EDITABLE_FIELDS structural guardrail (V5, security review SF1)", () => {
  it("never includes dataConfidence or lastVerifiedAt — both are derived, cache-only columns whose sole writer is refreshCampVerificationCache", () => {
    expect(EDITABLE_FIELDS.has("dataConfidence")).toBe(false);
    expect(EDITABLE_FIELDS.has("lastVerifiedAt")).toBe(false);
  });

  it("still allows genuinely admin-editable Camp fields through (sanity check that this isn't an empty/broken set)", () => {
    expect(EDITABLE_FIELDS.has("name")).toBe(true);
    expect(EDITABLE_FIELDS.has("description")).toBe(true);
    expect(EDITABLE_FIELDS.size).toBeGreaterThan(0);
  });
});

describe("CAMP_UPDATE_FIELDS structural guardrail (V13, mirrors V5 in the sibling assistant route)", () => {
  it("never includes dataConfidence or lastVerifiedAt — both are derived, cache-only columns whose sole writer is refreshCampVerificationCache", () => {
    expect(CAMP_UPDATE_FIELDS.has("dataConfidence")).toBe(false);
    expect(CAMP_UPDATE_FIELDS.has("lastVerifiedAt")).toBe(false);
  });

  it("still allows genuinely admin-editable Camp fields through (sanity check that this isn't an empty/broken set)", () => {
    expect(CAMP_UPDATE_FIELDS.has("name")).toBe(true);
    expect(CAMP_UPDATE_FIELDS.has("description")).toBe(true);
    expect(CAMP_UPDATE_FIELDS.size).toBeGreaterThan(0);
  });
});
