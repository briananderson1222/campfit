// What link intake records and reports, with no database access: safe to
// import from client components and unit tests. Rows are read and written in
// ./link-intake.

export type IntakeStatus = 'added' | 'listed' | 'queued' | 'failed';

/** What the intake found, in the same shape the link route answers with. */
export type IntakeOutcome = {
  pageKind?: 'camp' | 'listing';
  providerName?: string;
  providerCreated?: boolean;
  createdCamps?: { id: string; name: string; url: string }[];
  skippedCamps?: { name: string; campId?: string; listedAs?: string }[];
  incomplete?: boolean;
};

export type IntakeCampState = 'review' | 'read' | 'failed' | 'waiting';

export type IntakeRow = {
  id: string;
  url: string;
  area: string;
  status: IntakeStatus;
  detail: string | null;
  provider: string | null;
  providerName: string | null;
  run: string | null;
  browser: boolean;
  submitted: string;
  outcome: IntakeOutcome;
  /** How the first crawl of each drafted camp went. */
  camps: { id: string; name: string; state: IntakeCampState; proposal: string | null; archived: boolean }[];
};

export type IntakeScore = { links: number; added: number; listed: number; queued: number; failed: number; camps: number; review: number; read: number; campFailed: number; waiting: number };

/** One line of arithmetic over the rows, for the report and the page. */
export function scoreIntake(rows: Pick<IntakeRow, 'status' | 'camps'>[]): IntakeScore {
  const score: IntakeScore = { links: rows.length, added: 0, listed: 0, queued: 0, failed: 0, camps: 0, review: 0, read: 0, campFailed: 0, waiting: 0 };
  for (const row of rows) {
    score[row.status] += 1;
    for (const camp of row.camps) {
      if (camp.archived) continue;
      score.camps += 1;
      if (camp.state === 'failed') score.campFailed += 1;
      else score[camp.state] += 1;
    }
  }
  return score;
}
