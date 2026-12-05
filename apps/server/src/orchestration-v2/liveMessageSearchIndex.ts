import { liveAssistantCitationsToPlainText } from "@t3tools/shared/assistantCitations";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

import { MARKDOWN_LINK, nonPlaceholderMessageCondition } from "./messageSearchIndex.ts";

const excludedThreadSql = (alias: string) => `
  ${alias}.deleted_at IS NOT NULL
  OR ${alias}.archived_at IS NOT NULL
  OR (
    json_valid(${alias}.payload_json) IS 1
    AND (
      json_extract(${alias}.payload_json, '$.lineage.relationshipToParent') IS 'subagent'
      OR json_extract(${alias}.payload_json, '$.lineage.sideChat') IS 1
      OR json_extract(${alias}.payload_json, '$.lineage.workflowStep') IS 1
      OR json_type(${alias}.payload_json, '$.delegatedFrom') IS 'object'
      OR json_extract(${alias}.payload_json, '$.handoff.state') IS 'departed'
    )
  )
`;

/** Threads eligible for thread search (not archived, deleted, delegated, subagent, side chat, workflow step, or departed). */
export const searchableThreadCondition = (sql: SqlClient.SqlClient, alias = "threads") =>
  sql.literal(`NOT (${excludedThreadSql(alias)})`);

/**
 * Exclude attachment placeholders, generated notices, and non-searchable threads
 * (subagents, remote delegates, side chats, workflow steps, departed moves, archived, deleted).
 * Migration triggers, backfill, rebuild and scans share this predicate; `row` may be `new`.
 */
export const indexedMessageCondition = (sql: SqlClient.SqlClient, row = "messages") =>
  sql`
  ${sql.literal(`
  ${row}.streaming = 0
  AND json_valid(${row}.payload_json)
  AND (
    ${row}.role = 'assistant'
    OR (
      ${row}.role = 'user'
      AND COALESCE(json_extract(${row}.payload_json, '$.createdBy'), 'user') = 'user'
    )
  )
  AND NOT EXISTS (
    SELECT 1 FROM orchestration_v2_projection_threads AS excluded_threads
    WHERE excluded_threads.thread_id = ${row}.thread_id
      AND (${excludedThreadSql("excluded_threads")})
  )
`)}
  AND ${nonPlaceholderMessageCondition(sql, row)}
`;

// Curly apostrophes straight, as search folds a query, since iOS keyboards
// type "’" and others type "'".
const foldApostrophes = (text: string) => `replace(replace(${text}, '’', ''''), '‘', '''')`;

const readableText = (row: string) =>
  `COALESCE(${row}.search_text, json_extract(${row}.payload_json, '$.text'))`;

export const readableMessageLinkLabels = (text: string) =>
  text.replace(MARKDOWN_LINK, (link, _open: string, label: string, address: string) =>
    /^\]\(<?t3-citation:/i.test(address)
      ? link
      : label.replace(
          /\\([\\*_~&])|&#9(1|3);/g,
          (_match, escaped?: string, code?: string) => escaped ?? (code === "1" ? "[" : "]"),
        ),
  );

export const liveReadableSearchText = (text: string) => {
  const readable = readableMessageLinkLabels(liveAssistantCitationsToPlainText(text));
  return readable === text ? null : readable;
};

/** What the index stores for a message, so a scan matches the folded query as the index does. */
const foldedMessageSearchText = (sql: SqlClient.SqlClient, row = "messages") =>
  sql.literal(foldApostrophes(readableText(row)));

/**
 * A message's stored text with apostrophes folded, what the index held before
 * migration 81. Migration 69's backfill uses it. `payload` is the message's
 * JSON column.
 */
const indexedMessageText = (sql: SqlClient.SqlClient, payload: string) =>
  sql.literal(foldApostrophes(`json_extract(${payload}, '$.text')`));

// What the index stores: a message's readable text with apostrophes folded.
// Migrations 69 and 74 create the triggers before migration 81 adds
// search_text, and `t3 doctor` can rebuild a database that has not migrated,
// so those fall back to the stored text.
const indexedText = Effect.fn("MessageSearchIndex.indexedText")(function* (
  sql: SqlClient.SqlClient,
) {
  const column = yield* sql`
    SELECT 1 FROM pragma_table_info('orchestration_v2_projection_messages')
    WHERE name = 'search_text'
  `;
  return column.length > 0
    ? (row: string) => foldedMessageSearchText(sql, row)
    : (row: string) => indexedMessageText(sql, `${row}.payload_json`);
});

const dropMessageSearchTriggers = Effect.fn("MessageSearchIndex.dropTriggers")(function* (
  sql: SqlClient.SqlClient,
) {
  yield* sql`DROP TRIGGER IF EXISTS orchestration_v2_message_search_insert`;
  yield* sql`DROP TRIGGER IF EXISTS orchestration_v2_message_search_update`;
  yield* sql`DROP TRIGGER IF EXISTS orchestration_v2_message_search_delete`;
  yield* sql`DROP TRIGGER IF EXISTS orchestration_v2_message_search_thread_exclude`;
  yield* sql`DROP TRIGGER IF EXISTS orchestration_v2_message_search_thread_include`;
});

const createMessageSearchTriggers = Effect.fn("MessageSearchIndex.createTriggers")(function* (
  sql: SqlClient.SqlClient,
) {
  yield* dropMessageSearchTriggers(sql);
  const text = yield* indexedText(sql);
  yield* sql`
      CREATE TRIGGER orchestration_v2_message_search_insert
      AFTER INSERT ON orchestration_v2_projection_messages
      WHEN ${indexedMessageCondition(sql, "new")}
      BEGIN
        INSERT INTO orchestration_v2_message_search (rowid, text)
        SELECT new.rowid, ${text("new")}
        WHERE json_extract(new.payload_json, '$.text') IS NOT NULL;
      END
    `;
  // Streaming deltas rewrite the row many times a second; skip them until the
  // message settles. Upserts rewrite every column, so re-index only when what
  // the index stores changed; migration 81's backfill writes only search_text.
  // Deleting a rowid the index never held is a no-op.
  yield* sql`
      CREATE TRIGGER orchestration_v2_message_search_update
      AFTER UPDATE ON orchestration_v2_projection_messages
      WHEN (old.streaming = 0 OR new.streaming = 0)
        AND (
          old.streaming IS NOT new.streaming
          OR old.role IS NOT new.role
          OR NOT (json_valid(old.payload_json) AND json_valid(new.payload_json))
          OR ${text("old")} IS NOT ${text("new")}
          OR json_extract(old.payload_json, '$.createdBy')
            IS NOT json_extract(new.payload_json, '$.createdBy')
        )
      BEGIN
        DELETE FROM orchestration_v2_message_search WHERE rowid = old.rowid AND old.streaming = 0;
        INSERT INTO orchestration_v2_message_search (rowid, text)
        SELECT new.rowid, ${text("new")}
        WHERE ${indexedMessageCondition(sql, "new")}
          AND json_extract(new.payload_json, '$.text') IS NOT NULL;
      END
    `;
  yield* sql`
      CREATE TRIGGER orchestration_v2_message_search_delete
      AFTER DELETE ON orchestration_v2_projection_messages
      WHEN old.streaming = 0
      BEGIN
        DELETE FROM orchestration_v2_message_search WHERE rowid = old.rowid;
      END
    `;
  // Keep archived, deleted, and departed threads out of FTS5 so they never eat the candidate cap.
  yield* sql`
      CREATE TRIGGER orchestration_v2_message_search_thread_exclude
      AFTER UPDATE ON orchestration_v2_projection_threads
      WHEN NOT (${sql.literal(excludedThreadSql("old"))})
        AND (${sql.literal(excludedThreadSql("new"))})
      BEGIN
        DELETE FROM orchestration_v2_message_search
        WHERE rowid IN (
          SELECT messages.rowid
          FROM orchestration_v2_projection_messages AS messages
          WHERE messages.thread_id = new.thread_id
            AND messages.streaming = 0
        );
      END
    `;
  yield* sql`
      CREATE TRIGGER orchestration_v2_message_search_thread_include
      AFTER UPDATE ON orchestration_v2_projection_threads
      WHEN (${sql.literal(excludedThreadSql("old"))})
        AND NOT (${sql.literal(excludedThreadSql("new"))})
      BEGIN
        DELETE FROM orchestration_v2_message_search
        WHERE rowid IN (
          SELECT messages.rowid
          FROM orchestration_v2_projection_messages AS messages
          WHERE messages.thread_id = new.thread_id
            AND messages.streaming = 0
        );
        INSERT INTO orchestration_v2_message_search (rowid, text)
        SELECT messages.rowid, ${text("messages")}
        FROM orchestration_v2_projection_messages AS messages
        WHERE messages.thread_id = new.thread_id
          AND ${indexedMessageCondition(sql, "messages")}
          AND json_extract(messages.payload_json, '$.text') IS NOT NULL;
      END
    `;
});

/** Replaces the search triggers with their current definition, where the index exists. */
export const recreateMessageSearchTriggers = Effect.fn("MessageSearchIndex.recreateTriggers")(
  function* (sql: SqlClient.SqlClient) {
    const index = yield* sql`
      SELECT 1 FROM sqlite_master WHERE name = 'orchestration_v2_message_search'
    `;
    if (index.length === 0) return;
    yield* createMessageSearchTriggers(sql);
  },
);

/**
 * Refills the search index from the messages table. The index is keyed by
 * message rowid, so anything that may renumber or copy rows (VACUUM, a dev
 * database copy) rebuilds it instead of trusting it. Databases from before
 * migration 69, or on an SQLite without FTS5 trigrams, have no index.
 */
export const rebuildMessageSearch = Effect.fn("MessageSearchIndex.rebuild")(function* (
  sql: SqlClient.SqlClient,
) {
  const index = yield* sql`
    SELECT 1 FROM sqlite_master WHERE name = 'orchestration_v2_message_search'
  `;
  if (index.length === 0) return;
  const text = yield* indexedText(sql);
  // One transaction: an interrupt between clear and refill would leave an
  // empty index that nothing repairs, since search only checks the table exists.
  yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`
        INSERT INTO orchestration_v2_message_search (orchestration_v2_message_search)
        VALUES ('delete-all')
      `;
      yield* sql`
        INSERT INTO orchestration_v2_message_search (rowid, text)
        SELECT messages.rowid, ${text("messages")}
        FROM orchestration_v2_projection_messages AS messages
        WHERE ${indexedMessageCondition(sql)}
          AND json_extract(messages.payload_json, '$.text') IS NOT NULL
      `;
    }),
  );
});
