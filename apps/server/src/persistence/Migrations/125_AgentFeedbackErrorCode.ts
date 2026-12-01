import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // The failed tool call an unprompted report follows. With the subject it names the problem, so
  // a repeat of one is found here and kept on this machine.
  const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(agent_feedback)`;
  if (!columns.some(({ name }) => name === "error_code")) {
    yield* sql`ALTER TABLE agent_feedback ADD COLUMN error_code TEXT`;
  }
  yield* sql`CREATE INDEX IF NOT EXISTS agent_feedback_problem_idx ON agent_feedback(subject, created_at)`;
});
