/**
 * The two digests a crawl proposal rests on: the prepared-text identity an
 * excerpt is checked against, and the content fingerprint a re-crawl may skip
 * extraction on. Each guard below is one a silent revert would otherwise pass.
 */
import { describe, expect, it } from "vitest";
import { createPreparedArtifact, prepareAndChunk } from "@kontourai/traverse";

import { resolveCitationText } from "@/lib/admin/citation-text";
import { fingerprintPreparedText, fingerprintSnapshotContent } from "@/lib/ingestion/content-fingerprint";
import { CAMP_FIELD_HINTS, CAMP_TARGET_SCHEMA } from "@/lib/ingestion/traverse-schema";
import { listingHtml } from "../fixtures/real-crawl/replay";

const SNAPSHOT_REF = "traverse-snapshot:camp-1?url=https%3A%2F%2Fpineridge.example%2Fdates-rates&sha256=" + "a".repeat(64) + "&fetchedAt=2026-10-01T00%3A00%3A00.000Z";
const body = listingHtml();
const snapshot = { body, contentType: "html" as const };
const preparedText = prepareAndChunk(body, "html").fullText;
const recorded = createPreparedArtifact(preparedText, { preparationMode: "markdown", sourceSnapshotRef: SNAPSHOT_REF });

describe("the text citations are checked against", () => {
  it("is the prepared text when the recorded digest reproduces from the snapshot", () => {
    const citation = resolveCitationText({ snapshotRef: SNAPSHOT_REF, snapshot, preparedArtifact: recorded });
    expect(citation).toMatchObject({ ok: true, space: "prepared", text: preparedText });
    expect(preparedText).toContain("**First Session:** June 6th - June 20th, 2027");
    expect(body).not.toContain("**First Session:**");
  });

  it("is refused when the recorded digest is not the digest of this snapshot's prepared text", () => {
    // A record of some other text, still claiming this snapshot.
    const other = createPreparedArtifact(`${preparedText}\nRegistration is now closed.`, { preparationMode: "markdown", sourceSnapshotRef: SNAPSHOT_REF });
    const citation = resolveCitationText({ snapshotRef: SNAPSHOT_REF, snapshot, preparedArtifact: other });
    expect(citation).toMatchObject({ ok: false, reason: "digest-mismatch" });
  });

  it("is refused when the record names a different snapshot", () => {
    const elsewhere = createPreparedArtifact(preparedText, { preparationMode: "markdown", sourceSnapshotRef: SNAPSHOT_REF.replace("camp-1", "camp-2") });
    const citation = resolveCitationText({ snapshotRef: SNAPSHOT_REF, snapshot, preparedArtifact: elsewhere });
    expect(citation).toMatchObject({ ok: false, reason: "snapshot-mismatch" });
  });

  it("is refused when the record was altered after it was written", () => {
    const citation = resolveCitationText({ snapshotRef: SNAPSHOT_REF, snapshot, preparedArtifact: { ...recorded, contentLength: recorded.contentLength + 1 } });
    expect(citation.ok).toBe(false);
  });

  it("is the raw body only for a proposal that recorded no prepared text", () => {
    expect(resolveCitationText({ snapshotRef: SNAPSHOT_REF, snapshot })).toEqual({ ok: true, space: "snapshot-body", text: body });
  });
});

describe("the content fingerprint", () => {
  const request = { targetSchema: CAMP_TARGET_SCHEMA, fieldHints: CAMP_FIELD_HINTS, provider: "relay-extraction-provider:codex:gpt-6.1-sol" };
  const base = fingerprintPreparedText(preparedText, request);

  it("detects a schedule change in a body module and refuses citations from the older dates", () => {
    const page = (day: number, revision: number) => {
      const options = JSON.stringify({ content: `<p>Workshop starts <strong>June ${day}, 2027</strong></p>`, revision });
      return `<html><body><div id="vue-website-component-42" data-component-type="content_module"
        data-column-id="body" data-options='${options}'></div></body></html>`;
    };
    const initial = page(7, 1);
    const prepared = prepareAndChunk(initial, "html").fullText;
    expect(prepared).toContain("Workshop starts **June 7, 2027**");
    const artifact = createPreparedArtifact(prepared, { preparationMode: "markdown", sourceSnapshotRef: SNAPSHOT_REF });
    const check = (body: string) => resolveCitationText({
      snapshotRef: SNAPSHOT_REF, snapshot: { body, contentType: "html" }, preparedArtifact: artifact,
    });
    const fingerprint = (body: string) => fingerprintSnapshotContent(body, "html", request);
    expect(fingerprint(initial)).toBe(fingerprintPreparedText(prepared, request));
    expect(fingerprint(page(7, 2))).toBe(fingerprint(initial));
    expect(check(page(7, 2))).toMatchObject({ ok: true, text: prepared });
    expect(fingerprint(page(8, 2))).not.toBe(fingerprint(initial));
    expect(check(page(8, 2))).toMatchObject({ ok: false, reason: "digest-mismatch" });
  });

  it("keeps the image description and dates without fingerprinting inline image bytes", () => {
    const page = (byte: string, day: number) =>
      `<main><img alt="Summer camp" src="data:image/png;base64,${byte.repeat(70000)}"><p>June ${day}, 2027</p></main>`;
    const first = prepareAndChunk(page("A", 21), "html");
    expect(first.chunks).toHaveLength(1);
    expect(first.fullText).toContain("Summer camp");
    expect(first.fullText).toContain("June 21, 2027");
    expect(first.fullText).not.toContain("data:image");
    const artifact = createPreparedArtifact(first.fullText, { preparationMode: "markdown", sourceSnapshotRef: SNAPSHOT_REF });
    for (const day of [21, 22]) {
      const body = page("B", day);
      const check = resolveCitationText({ snapshotRef: SNAPSHOT_REF, snapshot: { body, contentType: "html" }, preparedArtifact: artifact });
      expect(check.ok).toBe(day === 21);
      const fingerprint = fingerprintPreparedText(prepareAndChunk(body, "html").fullText, request);
      expect(fingerprint === fingerprintPreparedText(first.fullText, request)).toBe(day === 21);
    }
  });

  it("is stable for the same text and request", () => {
    expect(fingerprintPreparedText(preparedText, { ...request, fieldHints: { ...CAMP_FIELD_HINTS } })).toBe(base);
  });

  it("changes when the schema changes", () => {
    expect(fingerprintPreparedText(preparedText, { ...request, targetSchema: CAMP_TARGET_SCHEMA.slice(1) })).not.toBe(base);
  });

  it("changes when a hint changes", () => {
    expect(fingerprintPreparedText(preparedText, { ...request, fieldHints: { ...CAMP_FIELD_HINTS, "site-hint-0": "Session Full means FULL" } })).not.toBe(base);
  });

  it("changes when the model or runtime profile changes", () => {
    expect(fingerprintPreparedText(preparedText, { ...request, provider: "relay-extraction-provider:anthropic-compatible:glm-5.2" })).not.toBe(base);
  });

  it("changes when the text changes, and not for the per-request email token", () => {
    expect(fingerprintPreparedText(preparedText.replace("$3,850", "$3,950"), request)).not.toBe(base);
    const refetched = prepareAndChunk(listingHtml({ cfEmail: "35565458457551585b461b5a4752" }), "html").fullText;
    expect(refetched).not.toBe(preparedText);
    expect(fingerprintPreparedText(refetched, request)).toBe(base);
  });
});
