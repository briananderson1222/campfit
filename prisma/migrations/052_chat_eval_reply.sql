-- The answer a model wrote in a chat evaluation. It is built only from the
-- case's question and a fixed sample report, so it holds no live data, and
-- an admin choosing a model needs to read it: the checks catch an invented
-- figure, not a poor sentence.
ALTER TABLE "ChatEvalResult" ADD COLUMN reply text CHECK (reply IS NULL OR length(reply) <= 1500);
