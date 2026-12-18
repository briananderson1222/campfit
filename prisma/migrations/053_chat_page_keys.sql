-- Chat page keys now match the page names: Source checks and Drafts and
-- leads were stored under the names those pages had before.
UPDATE "ChatEvalCase" SET page = 'source-checks' WHERE page = 'listing-checks';
UPDATE "ChatEvalCase" SET page = 'drafts-and-leads' WHERE page = 'directory-review';
