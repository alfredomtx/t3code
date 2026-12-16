import { assert, describe, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as Ref from "effect/Ref";
import * as Logger from "effect/Logger";
import * as Console from "effect/Console";
import * as NodeUtil from "node:util";
import type { DatabaseMigrationProgress as Progress } from "@t3tools/contracts";
import {
  databaseMigrationProgress,
  DATABASE_MIGRATION_PROGRESS_MESSAGE,
} from "@t3tools/shared/databaseMigrationLog";
import * as DatabaseMigrationProgress from "./DatabaseMigrationProgress.ts";

import {
  BUILD_MIGRATION_HEAD,
  checkMigrations,
  migrationManifest,
  runMigrations,
} from "./Migrations.ts";
import WorkflowRunTagIndex from "./Migrations/127_WorkflowRunTagIndex.ts";
import PullRequestThreadIndex from "./Migrations/128_PullRequestThreadIndex.ts";
import WorkflowRunReferenceLookup from "./Migrations/129_WorkflowRunReferenceLookup.ts";
import ExcludeAttachmentPlaceholders from "./Migrations/075_ExcludeAttachmentPlaceholdersFromSearch.ts";
import SubagentDeliveryState from "./Migrations/076_SubagentDeliveryState.ts";
import ProjectPinArchive from "./Migrations/077_ProjectionProjectsPinArchive.ts";
import RepairSettledOverride from "./Migrations/078_RepairBooleanSettledOverride.ts";
import DropCorrelationIndex from "./Migrations/079_DropOrchestrationEventCorrelationIndex.ts";
import DelegatedRecoveryIndexes from "./Migrations/080_DelegatedRecoveryIndexes.ts";
import ScheduledTaskThreadMode from "./Migrations/081_ScheduledTaskThreadMode.ts";

import ProjectionMessageSearchText from "./Migrations/082_ProjectionMessageSearchText.ts";
import TurnItemConversationIndex from "./Migrations/083_TurnItemConversationIndex.ts";
import CommandReadIndexes from "./Migrations/084_CommandReadIndexes.ts";
import LastExecutedRunIndex from "./Migrations/085_LastExecutedRunIndex.ts";
import TurnItemCounts from "./Migrations/086_TurnItemCounts.ts";
import QueuedTurnInputIndex from "./Migrations/087_QueuedTurnInputIndex.ts";
import ProjectionProjectsCustomTitle from "./Migrations/088_ProjectionProjectsCustomTitle.ts";
import TurnItemTypeStatusIndex from "./Migrations/089_TurnItemTypeStatusIndex.ts";
import ShellThreadReadIndexes from "./Migrations/090_ShellThreadReadIndexes.ts";
import AuthConnectDevices from "./Migrations/091_AuthConnectDevices.ts";
import AuthConnectDeniedRequests from "./Migrations/092_AuthConnectDeniedRequests.ts";
import QueuedTurnInputIndexJsonValid from "./Migrations/093_QueuedTurnInputIndexJsonValid.ts";
import ProviderTurnAttemptIndex from "./Migrations/094_ProviderTurnAttemptIndex.ts";
import TurnItemMessageOrdinalIndex from "./Migrations/095_TurnItemMessageOrdinalIndex.ts";
import RepairStaleTitleRegeneration from "./Migrations/097_RepairStaleTitleRegeneration.ts";
import IssueTrackerBindings from "./Migrations/098_IssueTrackerBindings.ts";
import ActiveShellIndexIndexes from "./Migrations/099_ActiveShellIndexIndexes.ts";
import TurnItemInlineWorkOutput from "./Migrations/096_TurnItemInlineWorkOutput.ts";

import BackgroundRecoveryIndexes from "./Migrations/100_BackgroundRecoveryIndexes.ts";

import TurnStartReadIndexes from "./Migrations/101_TurnStartReadIndexes.ts";

import DelegatedTaskReadIndexes from "./Migrations/102_DelegatedTaskReadIndexes.ts";

import ThreadItemCounts from "./Migrations/103_ThreadItemCounts.ts";

const v2Migrations = migrationManifest.filter(([id]) => id >= 55);
const newerMigrationId = BUILD_MIGRATION_HEAD + 1;

const history = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ readonly migration_id: number; readonly name: string }>`
    SELECT migration_id, name FROM effect_sql_migrations ORDER BY migration_id
  `;
  return rows.map((row) => [row.migration_id, row.name] as const);
});

const v2TableCount = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'orchestration_v2_%'
  `;
  return rows.length;
});

describe("runMigrations", () => {
  it.effect.each([86, 97, 101, 112, 122, 138])(
    "upgrades published Personal history through %s without reusing its ids",
    (head) =>
      Effect.gen(function* () {
        yield* runMigrations({ toMigrationInclusive: head });
        const published = yield* history;
        assert.deepStrictEqual(
          published,
          migrationManifest.filter(([id]) => id <= head),
        );
        assert.deepStrictEqual(
          yield* runMigrations(),
          migrationManifest.filter(([id]) => id > head),
        );
        assert.deepStrictEqual(yield* history, migrationManifest);
        assert.deepStrictEqual(yield* runMigrations(), []);
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect.each([
    74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97,
    98, 99, 100, 101, 102,
  ])("upgrades official history through %s without repeating schema changes", (head) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 73 });
      const official = [
        [74, "ExcludeAttachmentPlaceholdersFromSearch", ExcludeAttachmentPlaceholders],
        [75, "SubagentDeliveryState", SubagentDeliveryState],
        [76, "ProjectionProjectsPinArchive", ProjectPinArchive],
        [77, "RepairBooleanSettledOverride", RepairSettledOverride],
        [78, "DropOrchestrationEventCorrelationIndex", DropCorrelationIndex],
        [79, "DelegatedRecoveryIndexes", DelegatedRecoveryIndexes],
        [80, "ScheduledTaskThreadMode", ScheduledTaskThreadMode],
        [81, "ProjectionMessageSearchText", ProjectionMessageSearchText],
        [82, "TurnItemConversationIndex", TurnItemConversationIndex],
        [83, "CommandReadIndexes", CommandReadIndexes],
        [84, "LastExecutedRunIndex", LastExecutedRunIndex],
        [85, "TurnItemCounts", TurnItemCounts],
        [86, "QueuedTurnInputIndex", QueuedTurnInputIndex],
        [87, "ProjectionProjectsCustomTitle", ProjectionProjectsCustomTitle],
        [88, "TurnItemTypeStatusIndex", TurnItemTypeStatusIndex],
        [89, "ShellThreadReadIndexes", ShellThreadReadIndexes],
        [90, "AuthConnectDevices", AuthConnectDevices],
        [91, "AuthConnectDeniedRequests", AuthConnectDeniedRequests],
        [92, "QueuedTurnInputIndexJsonValid", QueuedTurnInputIndexJsonValid],
        [93, "ProviderTurnAttemptIndex", ProviderTurnAttemptIndex],
        [94, "TurnItemMessageOrdinalIndex", TurnItemMessageOrdinalIndex],
        [95, "TurnItemInlineWorkOutput", TurnItemInlineWorkOutput],
        [96, "RepairStaleTitleRegeneration", RepairStaleTitleRegeneration],
        [97, "IssueTrackerBindings", IssueTrackerBindings],
        [98, "ActiveShellIndexIndexes", ActiveShellIndexIndexes],
        [99, "BackgroundRecoveryIndexes", BackgroundRecoveryIndexes],
        [100, "TurnStartReadIndexes", TurnStartReadIndexes],
        [101, "DelegatedTaskReadIndexes", DelegatedTaskReadIndexes],
        [102, "ThreadItemCounts", ThreadItemCounts],
      ] as const;
      for (const [id, name, migration] of official) {
        if (id > head) break;
        yield* migration;
        yield* sql`INSERT INTO effect_sql_migrations (migration_id, name) VALUES (${id}, ${name})`;
      }
      yield* runMigrations();
      assert.deepStrictEqual(yield* history, migrationManifest);
      assert.deepStrictEqual(yield* runMigrations(), []);
      const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(scheduled_tasks)`;
      assert.strictEqual(
        columns.filter(({ name }) => name === "bound_model_selection_mode").length,
        1,
      );
      assert.lengthOf(
        yield* sql`SELECT completion_delivery_state FROM orchestration_v2_projection_subagents`,
        0,
      );
      assert.lengthOf(yield* sql`SELECT pinned_at, archived_at FROM projection_projects`, 0);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect.each([120, 121, 122, 123, 124, 125])(
    "upgrades official tail through %s after the Personal repairs",
    (head) =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* runMigrations({ toMigrationInclusive: 120 });
        yield* sql`ALTER TABLE scheduled_tasks DROP COLUMN bound_model_selection_mode`;
        yield* sql`DELETE FROM effect_sql_migrations WHERE migration_id = 74`;
        yield* sql`UPDATE effect_sql_migrations SET migration_id = migration_id - 1 WHERE migration_id > 74`;
        yield* sql`INSERT INTO effect_sql_migrations (migration_id, name) VALUES (120, 'PeerLinkReachabilityErrors')`;
        yield* sql`INSERT INTO effect_sql_migrations (migration_id, name) VALUES (121, 'GuardDeferredSlashCommandIndex')`;
        const mixed = yield* history;
        assert.isTrue(Exit.isFailure(yield* Effect.exit(runMigrations())));
        assert.deepStrictEqual(yield* history, mixed);
        yield* sql`DELETE FROM effect_sql_migrations WHERE migration_id IN (119, 121)`;
        const incomplete = yield* history;
        assert.isTrue(Exit.isFailure(yield* Effect.exit(runMigrations())));
        assert.deepStrictEqual(yield* history, incomplete);
        yield* sql`INSERT INTO effect_sql_migrations (migration_id, name) VALUES (119, 'WorkflowRunSubject')`;

        if (head >= 121) {
          yield* sql`ALTER TABLE agent_feedback ADD COLUMN error_code TEXT`;
          yield* sql`CREATE INDEX agent_feedback_problem_idx ON agent_feedback(subject, created_at)`;
          yield* sql`INSERT INTO effect_sql_migrations (migration_id, name) VALUES (121, 'AgentFeedbackErrorCode')`;
        }
        if (head >= 122) {
          yield* sql`CREATE TABLE workflow_opened_run_receipts (
          workflow TEXT NOT NULL,
          idempotency_key TEXT NOT NULL,
          PRIMARY KEY (workflow, idempotency_key)
        ) WITHOUT ROWID`;
          yield* sql`INSERT INTO workflow_opened_run_receipts VALUES ('workflow', 'receipt')`;
          yield* sql`INSERT INTO effect_sql_migrations (migration_id, name) VALUES (122, 'WorkflowOpenedRunReceipts')`;
        }

        if (head >= 123) {
          yield* WorkflowRunTagIndex;
          yield* sql`INSERT INTO effect_sql_migrations (migration_id, name) VALUES (123, 'WorkflowRunTagIndex')`;
        }
        if (head >= 124) {
          yield* PullRequestThreadIndex;
          yield* sql`INSERT INTO effect_sql_migrations (migration_id, name) VALUES (124, 'PullRequestThreadIndex')`;
        }
        if (head >= 124) {
          const before = yield* history;
          yield* sql`DROP INDEX orchestration_v2_projection_threads_pull_requests_idx`;
          yield* sql`
            CREATE INDEX orchestration_v2_projection_threads_pull_requests_idx
            ON orchestration_v2_projection_threads(updated_at, thread_id, archived_at)
            WHERE deleted_at IS NULL
              AND (CASE WHEN json_valid(payload_json) THEN json_type(payload_json, '$.pull Requests[0]') END) IS NOT NULL
          `;
          const checked = yield* Effect.flip(checkMigrations());
          assert.include(checked.message, "does not match");
          assert.isTrue(Exit.isFailure(yield* Effect.exit(runMigrations())));
          assert.deepStrictEqual(yield* history, before);
          yield* sql`DROP INDEX orchestration_v2_projection_threads_pull_requests_idx`;
          yield* PullRequestThreadIndex;
        }
        if (head >= 125) {
          yield* WorkflowRunReferenceLookup;
          yield* sql`INSERT INTO effect_sql_migrations (migration_id, name) VALUES (125, 'WorkflowRunReferenceLookup')`;
        }
        if (head >= 125) {
          const before = yield* history;
          yield* sql`DROP INDEX workflow_run_references_url`;
          assert.isTrue(Exit.isFailure(yield* Effect.exit(runMigrations())));
          assert.deepStrictEqual(yield* history, before);
          yield* WorkflowRunReferenceLookup;
          yield* sql`INSERT INTO effect_sql_migrations (migration_id, name) VALUES (126, 'ScheduledTaskPendingOutcome')`;
          const unverified = yield* history;
          assert.isTrue(Exit.isFailure(yield* Effect.exit(runMigrations())));
          assert.deepStrictEqual(yield* history, unverified);
          yield* sql`
            INSERT INTO effect_sql_migrations (migration_id, name) VALUES
              (127, 'ScheduledRunPromptIndex'),
              (128, 'RunRestartContinuationIndex'),
              (129, 'PendingSettleScripts'),
              (130, 'CleanMessageSearchIndex'),
              (131, 'WorkflowRunResultPreviews'),
              (132, 'DropCommandReceiptSequenceIndex'),
              (133, 'StripStoredToolOutputImageBytes'),
              (134, 'RefreshLinkLabelSearchText'),
              (135, 'ScheduledTaskGateScript')
          `;
          const official6055 = yield* history;
          const schema = yield* sql`SELECT type, name, sql FROM sqlite_master ORDER BY name`;
          const refusal = yield* Effect.exit(runMigrations());
          assert.isTrue(Exit.isFailure(refusal));
          assert.include(String(refusal), "would skip required schema migrations");
          assert.deepStrictEqual(yield* history, official6055);
          assert.deepStrictEqual(
            yield* sql`SELECT type, name, sql FROM sqlite_master ORDER BY name`,
            schema,
          );
          assert.deepStrictEqual(yield* sql`SELECT * FROM workflow_opened_run_receipts`, [
            { workflow: "workflow", idempotency_key: "receipt" },
          ]);
          yield* sql`DELETE FROM effect_sql_migrations WHERE migration_id >= 126`;
        }

        if (head >= 121) {
          const before = yield* history;
          yield* sql`DROP INDEX agent_feedback_problem_idx`;
          yield* sql`CREATE INDEX agent_feedback_problem_idx ON agent_feedback(created_at, subject)`;
          const exit = yield* Effect.exit(runMigrations());
          assert.isTrue(Exit.isFailure(exit));
          assert.include(String(exit), "official migration ledger does not match");
          assert.deepStrictEqual(yield* history, before);
          yield* sql`DROP INDEX agent_feedback_problem_idx`;
          yield* sql`CREATE INDEX agent_feedback_problem_idx ON agent_feedback(subject, created_at)`;
        }

        assert.deepStrictEqual(yield* runMigrations(), [
          [74, "ScheduledTaskModelSelectionMode"],
          [121, "GuardDeferredSlashCommandIndex"],
          [122, "GuardMessageSearchTriggers"],
          [123, "PeerLinkReachabilityErrors"],
          [124, "NormalizeCitationSearchText"],
          [125, "AgentFeedbackErrorCode"],
          [126, "WorkflowOpenedRunReceipts"],
          [127, "WorkflowRunTagIndex"],
          [128, "PullRequestThreadIndex"],
          [129, "WorkflowRunReferenceLookup"],
          [130, "ScheduledTaskPendingOutcome"],
          [131, "ScheduledRunPromptIndex"],
          [132, "RunRestartContinuationIndex"],
          [133, "PendingSettleScripts"],
          [134, "CleanMessageSearchIndex"],
          [135, "WorkflowRunResultPreviews"],
          [136, "DropCommandReceiptSequenceIndex"],
          [137, "StripStoredToolOutputImageBytes"],
          [138, "RefreshLinkLabelSearchText"],
          [139, "ScheduledTaskGateScript"],
          [140, "DropUnusedNodeAndTurnItemIndexes"],
          [141, "EffectClaimIndex"],
          [142, "ActiveShellIndexDelegatedFrom"],
          [143, "TurnItemFoldPlanningIndexes"],
          [144, "LimitRecoveryWakeIndex"],
          [145, "PendingHandoffIndex"],
          [146, "ThreadWorktreeLookupIndex"],
          [147, "IssueThreadIndex"],
          [148, "ScheduledTaskSendMode"],
          [149, "SubagentResultTransferIndex"],
          [150, "EffectOutboxPruneIndex"],
          [151, "WorkflowStepThreadIndex"],
          [152, "HomeWidgets"],
          [153, "HomeWidgetInlineWorkOutput"],
        ]);
        assert.deepStrictEqual(
          yield* sql`SELECT * FROM workflow_opened_run_receipts`,
          head >= 122 ? [{ workflow: "workflow", idempotency_key: "receipt" }] : [],
        );
        assert.deepStrictEqual(yield* history, migrationManifest);
        assert.deepStrictEqual(yield* runMigrations(), []);
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect("appends the official schema to Personal 124 and resumes after 125", () =>
    Effect.gen(function* () {
      yield* runMigrations({ toMigrationInclusive: 124 });
      const prefix = yield* history;
      assert.deepStrictEqual(prefix, migrationManifest.slice(0, 124));
      assert.deepStrictEqual(yield* runMigrations({ toMigrationInclusive: 125 }), [
        [125, "AgentFeedbackErrorCode"],
      ]);
      assert.deepStrictEqual(yield* runMigrations(), migrationManifest.slice(125));
      assert.deepStrictEqual(yield* history, migrationManifest);
      assert.deepStrictEqual(yield* runMigrations(), []);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect("appends the new indexes to an existing Personal 126 database", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 126 });
      assert.deepStrictEqual(yield* history, migrationManifest.slice(0, 126));
      assert.deepStrictEqual(yield* runMigrations(), migrationManifest.slice(126));
      assert.deepStrictEqual(yield* history, migrationManifest);
      const indexes = yield* sql<{ readonly name: string }>`
        SELECT name FROM sqlite_schema WHERE type = 'index' AND name IN (
          'workflow_runs_status_tags', 'orchestration_v2_projection_threads_pull_requests_idx',
          'workflow_run_references_key', 'workflow_run_references_url'
        ) ORDER BY name
      `;
      assert.deepStrictEqual(
        indexes.map(({ name }) => name),
        [
          "orchestration_v2_projection_threads_pull_requests_idx",
          "workflow_run_references_key",
          "workflow_run_references_url",
          "workflow_runs_status_tags",
        ],
      );
      assert.deepStrictEqual(yield* runMigrations(), []);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect("appends pending outcome fields to Personal 129", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 129 });
      const before = yield* history;
      assert.deepStrictEqual(yield* runMigrations({ toMigrationInclusive: 130 }), [
        [130, "ScheduledTaskPendingOutcome"],
      ]);
      assert.deepStrictEqual((yield* history).slice(0, 129), before);
      const columns = yield* sql<{
        readonly name: string;
        readonly type: string;
        readonly notnull: number;
      }>`
        SELECT name, type, "notnull" FROM pragma_table_info('scheduled_tasks')
        WHERE name LIKE 'pending_outcome_%' ORDER BY name
      `;
      assert.deepStrictEqual(columns, [
        { name: "pending_outcome_message_id", type: "TEXT", notnull: 0 },
        { name: "pending_outcome_thread_id", type: "TEXT", notnull: 0 },
      ]);
      const published = yield* history;
      assert.deepStrictEqual(yield* runMigrations(), migrationManifest.slice(130));
      assert.deepStrictEqual((yield* history).slice(0, 130), published);
      assert.deepStrictEqual(yield* runMigrations(), []);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect("refuses to start when another migration took a V2 id", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 54 });
      yield* sql`
        INSERT INTO effect_sql_migrations (migration_id, name) VALUES (55, 'FutureMainMigration')
      `;
      const before = yield* history;

      assert.deepStrictEqual(yield* runMigrations({ toMigrationInclusive: 54 }), []);
      const exit = yield* Effect.exit(runMigrations());

      assert.isTrue(Exit.isFailure(exit));
      assert.include(String(exit), "55_OrchestrationV2 (recorded: FutureMainMigration)");
      assert.deepStrictEqual(yield* history, before);
      assert.strictEqual(yield* v2TableCount, 0);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect("upgrades a database at exactly 54, then rechecks it without a write lock", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 54 });
      const current = yield* Ref.make<Progress | null>(null);
      const steps: Array<Progress | null> = [];
      const loggedSteps: Array<Progress | null> = [];
      let output = "";
      const pretty = Logger.consolePretty({ mode: "tty", colors: false });
      const logger = Logger.make((options) => {
        pretty.log(options);
        if (String(options.message).startsWith(DATABASE_MIGRATION_PROGRESS_MESSAGE)) {
          steps.push(Ref.getUnsafe(current));
          loggedSteps.push(databaseMigrationProgress(output.slice(-4_000)));
        }
      });
      assert.deepStrictEqual(
        yield* runMigrations().pipe(
          Effect.provideService(DatabaseMigrationProgress.DatabaseMigrationProgress, { current }),
          Effect.provide(Logger.layer([logger], { mergeWithExisting: false })),
          Effect.provideService(Console.Console, {
            ...globalThis.console,
            log: (...args) => {
              output += `${NodeUtil.format(...args)}\n`;
            },
          }),
        ),
        v2Migrations,
      );
      assert.deepStrictEqual(
        steps.map((step) => step && { current: step.current, total: step.total }),
        v2Migrations.map((_, index) => ({ current: index + 1, total: v2Migrations.length })),
      );
      assert.isTrue(steps.some((step) => step?.long));
      assert.deepStrictEqual(loggedSteps, steps);
      assert.isNull(yield* Ref.get(current));
      assert.deepStrictEqual(
        yield* runMigrations().pipe(
          Effect.provideService(DatabaseMigrationProgress.DatabaseMigrationProgress, { current }),
        ),
        [],
      );
      assert.isNull(yield* Ref.get(current));
      assert.deepStrictEqual(yield* history, migrationManifest);
      assert.isAbove(yield* v2TableCount, 0);

      // query_only rejects BEGIN IMMEDIATE, which CLI startup would otherwise take on the live database.
      yield* sql`PRAGMA query_only = ON`;
      assert.deepStrictEqual(yield* runMigrations(), []);
      assert.deepStrictEqual(yield* history, migrationManifest);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect.each([70, 73, 74])(
    "upgrades published Personal migration %s and runs upstream migrations",
    (id) =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* runMigrations({ toMigrationInclusive: id - 1 });
        yield* sql`ALTER TABLE scheduled_tasks ADD COLUMN bound_model_selection_mode TEXT NOT NULL DEFAULT 'inherit_thread'`;
        yield* sql`INSERT INTO effect_sql_migrations (migration_id, name) VALUES (${id}, 'ScheduledTaskModelSelectionMode')`;
        yield* runMigrations();
        assert.deepStrictEqual(yield* history, migrationManifest);
        assert.deepStrictEqual(yield* runMigrations(), []);
        assert.lengthOf(yield* sql`SELECT fenced FROM peer_environment_links`, 0);
        const indexes = yield* sql<{ readonly name: string }>`
        SELECT name FROM sqlite_master WHERE type = 'index'
        AND name LIKE 'orchestration_v2_projection_turn_items_active_%'
      `;
        assert.sameMembers(
          indexes.map((index) => index.name),
          [
            "orchestration_v2_projection_turn_items_active_ordinal_idx",
            "orchestration_v2_projection_turn_items_active_run_idx",
          ],
        );
        const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(scheduled_tasks)`;
        assert.strictEqual(
          columns.filter((column) => column.name === "bound_model_selection_mode").length,
          1,
        );
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect.each([71, 73])("preserves legacy Personal history when id %s blocks migration", (id) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 69 });
      yield* sql`ALTER TABLE scheduled_tasks ADD COLUMN bound_model_selection_mode TEXT NOT NULL DEFAULT 'inherit_thread'`;
      yield* sql`INSERT INTO effect_sql_migrations (migration_id, name) VALUES (70, 'ScheduledTaskModelSelectionMode'), (${id}, 'UnknownMigration')`;
      const before = yield* history;
      assert.deepStrictEqual(yield* runMigrations({ toMigrationInclusive: 69 }), []);
      assert.deepStrictEqual(yield* history, before);
      assert.isTrue(Exit.isFailure(yield* Effect.exit(runMigrations())));
      assert.deepStrictEqual(yield* history, before);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect("keeps the migrations that finished before a later one failed", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 82 });
      yield* sql`CREATE TABLE orchestration_v2_projection_turn_item_counts (thread_id TEXT)`;

      const current = yield* Ref.make<Progress | null>(null);
      const exit = yield* Effect.exit(
        runMigrations().pipe(
          Effect.provideService(DatabaseMigrationProgress.DatabaseMigrationProgress, { current }),
        ),
      );

      assert.isTrue(Exit.isFailure(exit));
      assert.isNull(yield* Ref.get(current));
      assert.deepStrictEqual(
        yield* history,
        migrationManifest.filter(([id]) => id <= 85),
      );
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect("drops only the three retired indexes when upgrading Personal 139", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 139 });
      const schema = sql<{ name: string; sql: string | null }>`
        SELECT name, sql FROM sqlite_schema ORDER BY name
      `;
      const retired = new Set([
        "orchestration_v2_projection_nodes_parent_idx",
        "orchestration_v2_projection_nodes_provider_turn_idx",
        "orchestration_v2_projection_turn_items_provider_turn_idx",
      ]);
      const before = yield* schema;
      assert.equal(before.filter(({ name }) => retired.has(name)).length, 3);
      const payload = JSON.stringify({
        text: String.raw`[\_\_nested\_\_.py](https://example.test/Foo_(bar_(baz)))`,
      });
      const storedText = String.raw`[\_\_nested\_\_.py](https://example.test/Foo_(bar_(baz)))`;
      yield* sql`
        INSERT INTO orchestration_v2_projection_messages (
          message_id, thread_id, role, streaming, created_at, updated_at, payload_json, search_text
        ) VALUES ('message:old', 'thread:old', 'user', 0, '2026-12-12', '2026-12-12', ${payload}, ${storedText})
      `;
      const oldMessage = sql`SELECT payload_json, search_text FROM orchestration_v2_projection_messages`;
      const original = yield* oldMessage;
      assert.deepStrictEqual(yield* runMigrations({ toMigrationInclusive: 140 }), [
        [140, "DropUnusedNodeAndTurnItemIndexes"],
      ]);
      assert.deepStrictEqual(
        yield* schema,
        before.filter(({ name }) => !retired.has(name)),
      );
      assert.deepStrictEqual(yield* oldMessage, original);
      assert.deepStrictEqual(yield* runMigrations({ toMigrationInclusive: 140 }), []);
      assert.deepStrictEqual(yield* oldMessage, original);
      assert.deepStrictEqual(
        yield* runMigrations(),
        migrationManifest.filter(([id]) => id > 140),
      );
      assert.deepStrictEqual(yield* oldMessage, original);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect("rejects unknown migrations but permits a lower partial target", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations();
      assert.deepStrictEqual(yield* runMigrations({ toMigrationInclusive: 55 }), []);
      yield* sql`
        INSERT INTO effect_sql_migrations (migration_id, name)
        VALUES (${newerMigrationId}, 'NewerV2Migration')
      `;

      const failure = yield* Effect.flip(runMigrations());
      assert.equal(failure._tag, "MigrationError");
      assert.include(failure.message, `${newerMigrationId}_NewerV2Migration`);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect.each(["image/png", "IMAGE/PNG"])(
    "strips image bytes stored before #49136 from tool rows with a viewedImagePath and MIME %s",
    (mimeType) =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* runMigrations({ toMigrationInclusive: 134 });
        const prefix = yield* history;
        assert.deepStrictEqual(prefix, migrationManifest.slice(0, 134));
        const data = "iVBORw0KGgo".padEnd(4096, "A");
        const payload = {
          id: "item-read",
          threadId: "thread-1",
          type: "dynamic_tool",
          status: "completed",
          toolName: "Read",
          viewedImagePath: "/repo/shot.png",
          input: { file_path: "/repo/shot.png" },
          output:
            mimeType === "image/png"
              ? {
                  content: [
                    { type: "image", source: { type: "base64", data, media_type: mimeType } },
                  ],
                  structuredContent: {
                    type: "image",
                    file: { type: "image/png", sizeBytes: 3072 },
                  },
                }
              : { content: [{ source: { type: "base64", data, media_type: mimeType } }] },
        };
        yield* sql`
        INSERT INTO orchestration_v2_projection_turn_items (
          turn_item_id, thread_id, ordinal, type, status, updated_at, payload_json
        )
        VALUES (
          'item-read', 'thread-1', 1, 'dynamic_tool', 'completed',
          '2026-12-01T00:00:00.000Z', ${JSON.stringify(payload)}
        )
      `;
        yield* sql`
        INSERT INTO orchestration_events (
          event_id, aggregate_kind, stream_id, stream_version, event_type, occurred_at,
          command_id, causation_event_id, correlation_id, actor_kind, payload_json, metadata_json,
          application_event_version
        )
        VALUES (
          'event-read', 'thread', 'thread-1', 0, 'turn-item.updated', '2026-12-01T00:00:00.000Z',
          NULL, NULL, NULL, 'provider', ${JSON.stringify(payload)}, '{}', 2
        )
      `;

        assert.deepStrictEqual(yield* runMigrations(), [
          [135, "WorkflowRunResultPreviews"],
          [136, "DropCommandReceiptSequenceIndex"],
          [137, "StripStoredToolOutputImageBytes"],
          [138, "RefreshLinkLabelSearchText"],
          [139, "ScheduledTaskGateScript"],
          [140, "DropUnusedNodeAndTurnItemIndexes"],
          [141, "EffectClaimIndex"],
          [142, "ActiveShellIndexDelegatedFrom"],
          [143, "TurnItemFoldPlanningIndexes"],
          [144, "LimitRecoveryWakeIndex"],
          [145, "PendingHandoffIndex"],
          [146, "ThreadWorktreeLookupIndex"],
          [147, "IssueThreadIndex"],
          [148, "ScheduledTaskSendMode"],
          [149, "SubagentResultTransferIndex"],
          [150, "EffectOutboxPruneIndex"],
          [151, "WorkflowStepThreadIndex"],
          [152, "HomeWidgets"],
          [153, "HomeWidgetInlineWorkOutput"],
        ]);
        assert.deepStrictEqual((yield* history).slice(0, 134), prefix);

        const [row] = yield* sql<{ readonly payload_json: string }>`
        SELECT payload_json FROM orchestration_v2_projection_turn_items
        WHERE turn_item_id = 'item-read'
      `;
        const source = JSON.parse(row!.payload_json).output.content[0].source;
        assert.isUndefined(source.data);
        assert.strictEqual(source.sizeBytes, 3072);
        const [event] = yield* sql<{ readonly payload_json: string }>`
        SELECT payload_json FROM orchestration_events WHERE event_id = 'event-read'
      `;
        assert.deepStrictEqual(JSON.parse(event!.payload_json), JSON.parse(row!.payload_json));
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );
});

// The npm launcher reads the highest migration id from these file names.
it.effect("registers every migration file", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dir = path.join(import.meta.dirname, "Migrations");
    const files = (yield* fs.readDirectory(dir)).flatMap((name) => {
      const match = /^(\d+)_(\w+)\.ts$/.exec(name);
      return match ? [[Number(match[1]), match[2]] as const] : [];
    });
    assert.deepStrictEqual(
      files.toSorted(([a], [b]) => a - b),
      migrationManifest,
    );
  }).pipe(Effect.provide(NodeServices.layer)),
);
