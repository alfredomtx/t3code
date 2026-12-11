import { assert, it } from "@effect/vitest";
import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { indexedSearchText } from "../../orchestration-v2/messageSearchTextV138.ts";
import { runMigrations } from "../Migrations.ts";

const createdAt = "2026-12-01T00:00:00.000Z";

it.layer(NodeSqliteClient.layer({ filename: ":memory:" }))(
  "138_RefreshLinkLabelSearchText",
  (it) => {
    it.effect("re-indexes messages stored before link labels decoded every escape", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* runMigrations({ toMigrationInclusive: 137 });
        const history = sql`SELECT * FROM effect_sql_migrations ORDER BY migration_id`;
        const prefix = yield* history;
        // As the previous release stored them: escapes it did not decode left search_text NULL.
        const insertMessage = (
          messageId: string,
          text: string,
          searchText: string | null,
          streaming = 0,
        ) => sql`
          INSERT INTO orchestration_v2_projection_messages (
            message_id, thread_id, role, streaming, created_at, updated_at, payload_json, search_text
          ) VALUES (
            ${messageId}, 'thread:links', 'user', ${streaming}, ${createdAt}, ${createdAt},
            ${JSON.stringify({ text })}, ${searchText}
          )
        `;
        yield* insertMessage("escaped", String.raw`See [v1\.2 \#3](https://release.dev/n)`, null);
        yield* insertMessage(
          "partly-decoded",
          String.raw`Updated [posts.\$postId\_x.tsx](https://example.test/source)`,
          String.raw`Updated posts.\$postId_x.tsx`,
        );
        yield* insertMessage(
          "old-literal",
          "Read [&#91;guide&#93;(https://inner.test)](https://outer.test)",
          "Read [guide](https://inner.test)",
        );
        yield* insertMessage("plain", "See [notes](https://example.test/notes)", null);
        const dotCitation = serializeAssistantCitation({
          version: 1,
          environmentId: EnvironmentId.make("environment:local"),
          threadId: ThreadId.make(".."),
          messageId: MessageId.make("."),
          text: "Dot citation",
          start: 0,
          end: 12,
          prefix: "",
          suffix: "",
        });
        yield* insertMessage("dot-citation", dotCitation, null);
        yield* insertMessage(
          "nested-citation",
          `![Before ${dotCitation} after](https://example.test/outerneedle)`,
          null,
        );
        yield* insertMessage(
          "nested-citation-scheme",
          `![Other ${dotCitation} after](t3-citation://v1/schemeneedle)`,
          null,
        );
        yield* insertMessage(
          "citation-in-title",
          `[Assistant quote](t3-citation://v1/titleneedle "${dotCitation}")`,
          null,
        );
        yield* insertMessage("streaming", "See [stream](https://example.test/stream)", null, 1);
        yield* insertMessage("unrelated", "No links here", null);
        const indexed = (phrase: string) =>
          sql<{ readonly message_id: string }>`
            SELECT messages.message_id
            FROM orchestration_v2_message_search AS search
            INNER JOIN orchestration_v2_projection_messages AS messages
              ON messages.rowid = search.rowid
            WHERE orchestration_v2_message_search MATCH ${phrase}
          `.pipe(Effect.map((rows) => rows.map((row) => row.message_id)));
        assert.deepEqual(yield* indexed('"v1.2 #3"'), []);
        assert.deepEqual(yield* indexed('"posts.$postId_x.tsx"'), []);

        assert.deepEqual(yield* runMigrations({ toMigrationInclusive: 138 }), [
          [138, "RefreshLinkLabelSearchText"],
        ]);
        assert.deepEqual((yield* history).slice(0, 137), prefix);
        assert.isEmpty(yield* runMigrations({ toMigrationInclusive: 138 }));

        assert.deepEqual(yield* indexed('"v1.2 #3"'), ["escaped"]);
        assert.deepEqual(yield* indexed('"posts.$postId_x.tsx"'), ["partly-decoded"]);
        const literal = "Read [&#91;guide&#93;(https://inner.test)](https://outer.test)";
        yield* insertMessage("new-literal", literal, indexedSearchText(literal));
        const [plain] = yield* sql<{ readonly search_text: string | null }>`
          SELECT search_text FROM orchestration_v2_projection_messages WHERE message_id = 'plain'
        `;
        assert.strictEqual(plain!.search_text, "See notes");
        assert.sameMembers(yield* indexed('"inner.test"'), ["old-literal", "new-literal"]);
        assert.deepEqual(yield* indexed('"outer.test"'), []);
        assert.sameMembers(yield* indexed('"dot citation"'), [
          "dot-citation",
          "nested-citation",
          "nested-citation-scheme",
        ]);
        assert.deepEqual(yield* indexed('"before dot citation after"'), ["nested-citation"]);
        assert.isEmpty(yield* indexed('"outerneedle"'));
        assert.deepEqual(yield* indexed('"other dot citation after"'), ["nested-citation-scheme"]);
        assert.isEmpty(yield* indexed('"schemeneedle"'));
        assert.isEmpty(yield* indexed('"titleneedle"'));
        assert.deepEqual(yield* indexed('"assistant quote"'), ["citation-in-title"]);
        assert.deepEqual(
          yield* sql`SELECT message_id, search_text FROM orchestration_v2_projection_messages
            WHERE message_id IN ('streaming', 'unrelated') ORDER BY message_id`,
          [
            { message_id: "streaming", search_text: null },
            { message_id: "unrelated", search_text: null },
          ],
        );
      }),
    );
  },
);
