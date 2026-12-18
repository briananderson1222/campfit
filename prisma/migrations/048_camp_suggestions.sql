-- A signed-in user can suggest a camp by its link. It is a third kind of
-- private request, kept and removed exactly like the other two, and read by
-- site admins in the same inbox.
ALTER TABLE "PrivateRequest" DROP CONSTRAINT "PrivateRequest_topic_check";
ALTER TABLE "PrivateRequest" ADD CONSTRAINT "PrivateRequest_topic_check"
  CHECK (topic IN ('Privacy','Provider','Camp'));
