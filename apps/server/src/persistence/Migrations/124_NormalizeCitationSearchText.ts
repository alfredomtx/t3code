import { assistantCitationsToPlainText } from "@t3tools/shared/assistantCitations";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Keep the 5492 link rules here so future search changes do not change this backfill.
const MARKDOWN_LINK =
  /(!?\[)((?:[^[\]\n]|\[[^[\]\n]*\])*)(\]\((?:<(?:\\.|[^<>\\\n])*>|(?:\\\S|[^()\s\\]|\([^()\s]*\))*)(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|\((?:\\.|[^()\\\n])*\)))?[ \t]*\))/g;
const ESCAPED_LABEL = /\\([\\*_~&])|&#9(1|3);/g;

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const pageSize = 500;
  let afterMessageId = "";
  while (true) {
    const rows = yield* sql<{
      readonly message_id: string;
      readonly text: string | null;
      readonly search_text: string | null;
    }>`
      SELECT message_id, search_text,
        CASE WHEN json_valid(payload_json) THEN
          CASE WHEN json_type(payload_json, '$.text') = 'text'
            THEN json_extract(payload_json, '$.text') END
        END AS text
      FROM orchestration_v2_projection_messages
      WHERE message_id > ${afterMessageId}
        AND payload_json LIKE '%t3-citation://%'
      ORDER BY message_id
      LIMIT ${pageSize}
    `;
    for (const row of rows) {
      if (row.text === null) continue;
      const expanded = assistantCitationsToPlainText(row.text);
      if (expanded === row.text) continue;
      const readable = expanded.replace(MARKDOWN_LINK, (link, _open: string, label: string) => {
        const decoded = label.replace(
          ESCAPED_LABEL,
          (_match, escaped?: string, code?: string) => escaped ?? (code === "1" ? "[" : "]"),
        );
        return decoded === label ? link : decoded;
      });
      if (readable === row.search_text) continue;
      yield* sql`
        UPDATE orchestration_v2_projection_messages SET search_text = ${readable}
        WHERE message_id = ${row.message_id}
      `;
    }
    if (rows.length < pageSize) return;
    afterMessageId = rows.at(-1)!.message_id;
  }
});
