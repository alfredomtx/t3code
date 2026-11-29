import { assert, it } from "@effect/vitest";
import { ATTACHMENT_ONLY_BOOTSTRAP_PROMPT } from "@t3tools/shared/composerContextReferences";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as SqlClient from "effect/sql/SqlClient";

import { DEFERRED_COMMAND_MESSAGE_CONDITION } from "../orchestration-v2/deferredCommandMessage.ts";
import { runMigrations } from "./Migrations.ts";
import legacy from "./testkit/fixtures/personal120-message-indexes.json" with { type: "json" };

const runThroughIndexRepairs = () => runMigrations({ toMigrationInclusive: 122 });

const memory = NodeSqliteClient.layer({ filename: ":memory:" });
const repairs = [
  [121, "GuardDeferredSlashCommandIndex"],
  [122, "GuardMessageSearchTriggers"],
] satisfies [[number, string], [number, string]];
const deferredIndex = "orchestration_v2_projection_messages_deferred_command_idx";
const timestamp = "2026-11-14T00:00:00.000Z";
const malformed = "{not json";

const ledger = (sql: SqlClient.SqlClient) =>
  sql`SELECT * FROM effect_sql_migrations ORDER BY migration_id`;

const messageIndexSchema = (sql: SqlClient.SqlClient) => sql<{ name: string; sql: string }>`
  SELECT name, sql FROM sqlite_schema
  WHERE name = ${deferredIndex}
    OR (type = 'trigger' AND tbl_name = 'orchestration_v2_projection_messages')
  ORDER BY name
`;

const dropSearchTriggers = Effect.fnUntraced(function* (sql: SqlClient.SqlClient) {
  yield* sql`DROP TRIGGER orchestration_v2_message_search_insert`;
  yield* sql`DROP TRIGGER orchestration_v2_message_search_update`;
  yield* sql`DROP TRIGGER orchestration_v2_message_search_delete`;
});

const restorePersonal120 = Effect.fnUntraced(function* (sql: SqlClient.SqlClient) {
  yield* runMigrations({ toMigrationInclusive: 120 });
  // The old DDL comes from the Personal 120 pin 601d3e60e, not today's shared SQL helpers.
  yield* sql`DROP INDEX ${sql(deferredIndex)}`;
  yield* dropSearchTriggers(sql);
  for (const ddl of Object.values(legacy)) yield* sql.unsafe(ddl);
});

const insertMessage = (
  sql: SqlClient.SqlClient,
  id: string,
  payload: string,
  {
    thread = "main",
    role = "assistant",
    searchText,
  }: {
    thread?: string;
    role?: string;
    searchText?: string;
  } = {},
) => sql`
  INSERT INTO orchestration_v2_projection_messages (
    message_id, thread_id, role, streaming, created_at, updated_at, payload_json, search_text
  )
  VALUES (${id}, ${thread}, ${role}, 0, ${timestamp}, ${timestamp}, ${payload}, ${searchText ?? null})
`;

const payload = (text: string) => JSON.stringify({ text });

const seedSearch = Effect.fnUntraced(function* (sql: SqlClient.SqlClient, upgraded: boolean) {
  const subagent = '{"lineage":{"relationshipToParent":"subagent"}}';
  yield* sql`
    INSERT INTO orchestration_v2_projection_threads (
      thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
      created_at, updated_at, payload_json
    ) VALUES
      ('main', 'project', 'Main', 'codex', 'full-access', 'default', ${timestamp}, ${timestamp}, '{}'),
      ('subagent', 'project', 'Subagent', 'codex', 'full-access', 'default', ${timestamp}, ${timestamp}, ${subagent}),
      ('damaged', 'project', 'Damaged', 'codex', 'full-access', 'default', ${timestamp}, ${timestamp}, ${upgraded ? subagent : malformed})
  `;
  yield* insertMessage(sql, "plain", payload("needle, it’s here"));
  yield* insertMessage(sql, "citation", payload("[Quote](t3-citation://v1/quote)"), {
    searchText: "readable needle from a citation",
  });
  yield* insertMessage(
    sql,
    "placeholder",
    payload(`Ultrathink:\n${ATTACHMENT_ONLY_BOOTSTRAP_PROMPT}`),
    {
      role: "user",
    },
  );
  yield* insertMessage(sql, "subagent", payload("needle from a subagent"), {
    thread: "subagent",
  });
  yield* insertMessage(sql, "damaged-thread", payload("needle from a damaged thread"), {
    thread: "damaged",
  });
  if (upgraded) {
    yield* sql`
      UPDATE orchestration_v2_projection_threads SET payload_json = ${malformed}
      WHERE thread_id = 'damaged'
    `;
    // Restore the old insert trigger after adding a corrupt row for the rebuild to encounter.
    yield* sql`DROP TRIGGER orchestration_v2_message_search_insert`;
  }
  yield* insertMessage(sql, "damaged-message", malformed);
  if (upgraded) yield* sql.unsafe(legacy.searchInsert);
});

const searchMatches = (sql: SqlClient.SqlClient, phrase: string) =>
  sql<{ message_id: string }>`
    SELECT messages.message_id
    FROM orchestration_v2_message_search AS search
    JOIN orchestration_v2_projection_messages AS messages ON messages.rowid = search.rowid
    WHERE orchestration_v2_message_search MATCH ${phrase}
    ORDER BY messages.message_id
  `.pipe(Effect.map((rows) => rows.map(({ message_id }) => message_id)));

const searchFixtureMatches = (sql: SqlClient.SqlClient) =>
  Effect.forEach(
    ['"needle"', '"readable needle"', '"it\'s here"', '"one or more files"'],
    (phrase) => searchMatches(sql, phrase),
  );

it.effect(
  "repairs persisted Personal 120 search triggers and rebuilds FTS to match a fresh database",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* restorePersonal120(sql);
      yield* seedSearch(sql, true);
      const before = yield* ledger(sql);
      const oldInsert = yield* Effect.exit(insertMessage(sql, "rejected", malformed));
      assert.isTrue(Exit.isFailure(oldInsert));
      assert.include(String(oldInsert), "malformed JSON");
      assert.deepEqual(yield* searchMatches(sql, '"needle"'), ["citation", "plain"]);
      yield* sql`INSERT INTO orchestration_v2_message_search (rowid, text) VALUES (-1, 'stale sentinel')`;

      const applied = yield* runThroughIndexRepairs();
      yield* insertMessage(sql, "bad-insert", malformed);
      yield* sql`DELETE FROM orchestration_v2_projection_messages WHERE message_id = 'bad-insert'`;
      assert.deepEqual(applied, repairs);
      assert.deepEqual((yield* ledger(sql)).slice(0, before.length), before);
      const fresh = yield* Effect.gen(function* () {
        const freshSql = yield* SqlClient.SqlClient;
        yield* runThroughIndexRepairs();
        yield* seedSearch(freshSql, false);
        return {
          schema: yield* messageIndexSchema(freshSql),
          matches: yield* searchFixtureMatches(freshSql),
        };
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" })));
      assert.deepEqual(fresh.matches, [
        ["citation", "damaged-thread", "plain"],
        ["citation"],
        ["plain"],
        [],
      ]);
      assert.deepEqual(yield* searchFixtureMatches(sql), fresh.matches);
      assert.deepEqual(yield* messageIndexSchema(sql), fresh.schema);
      const stale = yield* sql`
      SELECT rowid FROM orchestration_v2_message_search
      WHERE orchestration_v2_message_search MATCH '"stale sentinel"'
    `;
      assert.deepEqual(stale, []);

      yield* sql`
      UPDATE orchestration_v2_projection_messages SET payload_json = ${malformed}
      WHERE message_id = 'plain'
    `;
      assert.deepEqual(yield* searchMatches(sql, '"needle"'), ["citation", "damaged-thread"]);
      yield* sql`
      UPDATE orchestration_v2_projection_messages
      SET payload_json = ${payload("needle restored")}, thread_id = 'damaged'
      WHERE message_id = 'damaged-message'
    `;
      yield* insertMessage(sql, "new-in-damaged-thread", payload("needle new"), {
        thread: "damaged",
      });
      yield* sql`DELETE FROM orchestration_v2_projection_messages WHERE message_id = 'damaged-thread'`;
      yield* sql`DELETE FROM orchestration_v2_projection_messages WHERE message_id = 'plain'`;
      const finalMatches = ["citation", "damaged-message", "new-in-damaged-thread"];
      assert.deepEqual(yield* searchMatches(sql, '"needle"'), finalMatches);
      const after = yield* ledger(sql);
      assert.deepEqual(yield* runThroughIndexRepairs(), []);
      assert.deepEqual(yield* ledger(sql), after);
      assert.deepEqual(yield* searchMatches(sql, '"needle"'), finalMatches);
    }).pipe(Effect.provide(memory)),
);

it.effect("repairs Personal 120 slash command lookups even when optional FTS is absent", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* restorePersonal120(sql);
    yield* dropSearchTriggers(sql);
    yield* sql`DROP TABLE orchestration_v2_message_search`;
    const user = { role: "user" };
    yield* insertMessage(sql, "direct", payload("direct text"), user);
    yield* insertMessage(sql, "slash", payload("\u00a0/compact"), user);
    yield* insertMessage(sql, "ordinary", payload("ordinary"), user);
    yield* insertMessage(sql, "old-slash", payload("/old"), user);
    yield* insertMessage(sql, "assistant-slash", payload("/excluded"));
    const oldInsert = yield* Effect.exit(insertMessage(sql, "bad-user", malformed, user));
    assert.isTrue(Exit.isFailure(oldInsert));
    assert.include(String(oldInsert), "malformed JSON");

    const applied = yield* runThroughIndexRepairs();
    yield* insertMessage(sql, "bad-user", malformed, user);
    yield* sql`
      UPDATE orchestration_v2_projection_messages SET payload_json = ${malformed}
      WHERE message_id = 'old-slash'
    `;
    assert.deepEqual(applied, repairs);
    assert.deepEqual(
      yield* sql`SELECT name FROM sqlite_schema WHERE name LIKE 'orchestration_v2_message_search%'`,
      [],
    );

    const turnStartRead = sql<{ payload_json: string }>`
      SELECT payload_json FROM (
        SELECT payload_json, created_at, message_id FROM orchestration_v2_projection_messages
        WHERE thread_id = 'main' AND message_id IN ('direct')
        UNION
        SELECT payload_json, created_at, message_id FROM orchestration_v2_projection_messages
        WHERE thread_id = 'main' AND ${sql.literal(DEFERRED_COMMAND_MESSAGE_CONDITION)}
      ) ORDER BY created_at ASC, message_id ASC
    `;
    const [query, params] = turnStartRead.compile();
    const plan = yield* sql.unsafe<{ detail: string }>(`EXPLAIN QUERY PLAN ${query}`, params);
    assert.isTrue(
      plan.some(({ detail }) => detail.includes(deferredIndex)),
      JSON.stringify(plan),
    );
    assert.deepEqual(yield* turnStartRead, [
      { payload_json: payload("direct text") },
      { payload_json: payload("\u00a0/compact") },
    ]);
    yield* sql`DELETE FROM orchestration_v2_projection_messages WHERE message_id = 'bad-user'`;
    assert.deepEqual(yield* runThroughIndexRepairs(), []);
  }).pipe(Effect.provide(memory)),
);

it.effect("rolls back a partial search trigger replacement and retries only migration 122", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* restorePersonal120(sql);
    yield* insertMessage(sql, "plain", payload("needle"));
    yield* sql`DROP TRIGGER orchestration_v2_message_search_update`;
    const before = yield* ledger(sql);
    const oldTriggers = (yield* messageIndexSchema(sql)).filter(
      ({ name }) => name !== deferredIndex,
    );

    const exit = yield* Effect.exit(runThroughIndexRepairs());
    assert.isTrue(Exit.isFailure(exit));
    assert.include(String(exit), "no such trigger: orchestration_v2_message_search_update");
    assert.deepEqual(
      (yield* messageIndexSchema(sql)).filter(({ name }) => name !== deferredIndex),
      oldTriggers,
    );
    assert.deepEqual(yield* searchMatches(sql, '"needle"'), ["plain"]);
    const failedLedger = yield* ledger(sql);
    assert.deepEqual(failedLedger.slice(0, before.length), before);
    assert.deepEqual(
      failedLedger.slice(before.length).map(({ migration_id, name }) => [migration_id, name]),
      [repairs[0]],
    );

    yield* sql.unsafe(legacy.searchUpdate);
    assert.deepEqual(yield* runThroughIndexRepairs(), [repairs[1]]);
    assert.deepEqual(yield* searchMatches(sql, '"needle"'), ["plain"]);
    assert.deepEqual(yield* runThroughIndexRepairs(), []);
  }).pipe(Effect.provide(memory)),
);
