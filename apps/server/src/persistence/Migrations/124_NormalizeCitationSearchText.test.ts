import { assert, it } from "@effect/vitest";
import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { migrationManifest, runMigrations } from "../Migrations.ts";

const quote = serializeAssistantCitation({
  version: 1,
  environmentId: EnvironmentId.make("environment:local"),
  threadId: ThreadId.make("thread:source"),
  messageId: MessageId.make("source-answer"),
  text: "Beacon",
  start: 0,
  end: 6,
  prefix: "",
  suffix: "",
});
const link = "[\\_guide\\_](https://example.com/guide (Zirconmarker))";
const payload = JSON.stringify({ text: `${quote} ${link}` });
const oldSearchText = `Beacon ${link}`;
const newSearchText = "Beacon _guide_";

it.effect.each([true, false])("normalizes historical citations with FTS=%s", (withFts) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: 123 });
    const history = sql<{ migration_id: number; name: string }>`
          SELECT migration_id, name FROM effect_sql_migrations ORDER BY migration_id
        `;
    const prefix = yield* history;
    if (!withFts) {
      yield* sql`DROP TRIGGER orchestration_v2_message_search_insert`;
      yield* sql`DROP TRIGGER orchestration_v2_message_search_update`;
      yield* sql`DROP TRIGGER orchestration_v2_message_search_delete`;
      yield* sql`DROP TABLE orchestration_v2_message_search`;
    }
    const insert = (id: string, body: string, searchText: string | null) => sql`
          INSERT INTO orchestration_v2_projection_messages (
            message_id, thread_id, role, streaming, created_at, updated_at, payload_json, search_text
          ) VALUES (
            ${id}, 'thread:fixture', 'user', 0, '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z',
            ${body}, ${searchText}
          )
        `;
    yield* insert("a-first", payload, oldSearchText);
    yield* insert(
      "b-invalid",
      JSON.stringify({ text: "[Assistant quote](t3-citation://v1/invalid)" }),
      "keep invalid",
    );
    yield* insert(
      "dot-segment",
      JSON.stringify({ text: `${quote.replace("thread%3Asource", "%2E")} ${link}` }),
      "keep historical citation text",
    );
    yield* insert("c-malformed", '{"text":"t3-citation://', "keep malformed");
    yield* insert("d-plain", JSON.stringify({ text: link }), "keep plain");
    if (withFts) {
      yield* Effect.forEach(
        Array.from({ length: 1001 }, (_, i) => `page-${String(i).padStart(3, "0")}`),
        (id) => insert(id, payload, newSearchText),
        { discard: true },
      );
      yield* insert("z-later", payload, oldSearchText);
    }

    yield* sql`CREATE TABLE citation_updates (message_id TEXT NOT NULL)`;
    yield* sql`
          CREATE TRIGGER count_citation_updates AFTER UPDATE OF search_text
          ON orchestration_v2_projection_messages BEGIN
            INSERT INTO citation_updates VALUES (new.message_id);
          END
        `;
    const matches = (phrase: string) => sql<{ message_id: string }>`
          SELECT messages.message_id
          FROM orchestration_v2_message_search AS search
          JOIN orchestration_v2_projection_messages AS messages ON messages.rowid = search.rowid
          WHERE orchestration_v2_message_search MATCH ${phrase}
          ORDER BY messages.message_id
        `;
    if (withFts) {
      assert.deepStrictEqual(yield* matches('"zirconmarker"'), [
        { message_id: "a-first" },
        { message_id: "z-later" },
      ]);
    }

    const applied = yield* runMigrations({ toMigrationInclusive: 124 });
    const rows = yield* sql<{ message_id: string; payload_json: string; search_text: string }>`
          SELECT message_id, payload_json, search_text FROM orchestration_v2_projection_messages
        `;
    const byId = new Map(rows.map((row) => [row.message_id, row]));
    assert.strictEqual(byId.get("a-first")?.search_text, newSearchText);
    assert.strictEqual(byId.get("a-first")?.payload_json, payload);
    assert.strictEqual(byId.get("b-invalid")?.search_text, "keep invalid");
    assert.strictEqual(byId.get("dot-segment")?.search_text, "keep historical citation text");
    if (withFts) {
      assert.deepStrictEqual(yield* matches('"historical citation"'), [
        { message_id: "dot-segment" },
      ]);
    }
    assert.strictEqual(byId.get("c-malformed")?.search_text, "keep malformed");
    assert.strictEqual(byId.get("d-plain")?.search_text, "keep plain");
    assert.deepStrictEqual(applied, [[124, "NormalizeCitationSearchText"]]);
    assert.deepStrictEqual(
      prefix,
      migrationManifest.slice(0, 123).map(([migration_id, name]) => ({ migration_id, name })),
    );
    assert.deepStrictEqual(yield* history, [
      ...prefix,
      { migration_id: 124, name: "NormalizeCitationSearchText" },
    ]);
    assert.deepStrictEqual(yield* runMigrations({ toMigrationInclusive: 124 }), []);

    if (withFts) {
      assert.strictEqual(byId.get("z-later")?.search_text, newSearchText);
      assert.deepStrictEqual(yield* matches('"zirconmarker"'), []);
      assert.lengthOf(yield* matches('"beacon"'), 1003);
      assert.lengthOf(yield* matches('"guide"'), 1003);
    } else {
      assert.isEmpty(
        yield* sql`
            SELECT name FROM sqlite_master WHERE name LIKE 'orchestration_v2_message_search%'
          `,
      );
    }
    assert.deepStrictEqual(
      yield* sql`SELECT message_id FROM citation_updates ORDER BY message_id`,
      withFts
        ? [{ message_id: "a-first" }, { message_id: "z-later" }]
        : [{ message_id: "a-first" }],
    );
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
