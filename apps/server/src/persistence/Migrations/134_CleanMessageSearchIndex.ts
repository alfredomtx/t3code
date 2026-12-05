import {
  assistantCitationsToPlainText,
  liveAssistantCitationsToPlainText,
} from "@t3tools/shared/assistantCitations";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import {
  rebuildMessageSearch,
  readableMessageLinkLabels,
  recreateMessageSearchTriggers,
} from "../../orchestration-v2/liveMessageSearchIndex.ts";
import {
  liveReadableSearchText as previousLiveSearchText,
  readableSearchText as previousHistoricalSearchText,
} from "../../orchestration-v2/messageSearchIndex.ts";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Replay from the payload once. A decoded label can itself look like a Markdown link.
  let cursor: string | null = null;
  while (true) {
    type Row = { message_id: string; search_text: string | null; text: string };
    const rows: ReadonlyArray<Row> = yield* sql<Row>`
      SELECT message_id, search_text,
        CASE WHEN json_valid(payload_json) THEN
          CASE WHEN json_type(payload_json, '$.text') = 'text' THEN
            json_extract(payload_json, '$.text')
          END
        END AS text
      FROM orchestration_v2_projection_messages
      WHERE text LIKE '%](%'
        ${cursor === null ? sql`` : sql`AND message_id > ${cursor}`}
      ORDER BY message_id
      LIMIT 1000
    `;
    if (rows.length === 0) break;
    for (const row of rows) {
      const stored = row.search_text ?? row.text;
      const plain =
        (previousHistoricalSearchText(row.text) ?? row.text) === stored
          ? assistantCitationsToPlainText(row.text)
          : (previousLiveSearchText(row.text) ?? row.text) === stored
            ? liveAssistantCitationsToPlainText(row.text)
            : null;
      if (plain === null) continue;
      const labels = readableMessageLinkLabels(plain);
      if (labels !== stored) {
        yield* sql`UPDATE orchestration_v2_projection_messages SET search_text = ${labels}
          WHERE message_id = ${row.message_id}`;
      }
    }
    cursor = rows.at(-1)!.message_id;
  }
  yield* recreateMessageSearchTriggers(sql);
  yield* rebuildMessageSearch(sql);
});
