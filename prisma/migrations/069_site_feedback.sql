-- A signed-in parent with a confirmed email can send private site feedback.
-- It is a fourth kind of private request, kept and removed exactly like the
-- others (30 days or when resolved), and read by site admins in the same inbox.
ALTER TABLE "PrivateRequest" DROP CONSTRAINT "PrivateRequest_topic_check";
ALTER TABLE "PrivateRequest" ADD CONSTRAINT "PrivateRequest_topic_check"
  CHECK (topic IN ('Privacy','Provider','Camp','Feedback'));
