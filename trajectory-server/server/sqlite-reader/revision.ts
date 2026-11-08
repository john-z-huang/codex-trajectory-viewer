import { createHash, createHmac, randomBytes } from "node:crypto";
import { DATABASES, quoteIdentifier } from "./catalog.js";
import type {
  DatabaseSnapshot,
  RelationQuery,
  TableReadContext,
  TableSnapshot,
} from "./model.js";

// 签名仅在本进程有效；所有公开读取入口共用同一密钥。
const SNAPSHOT_KEY = randomBytes(32);
const MAX_SNAPSHOT_TOKEN_LENGTH = 8_192;

export class SupplementRevisionError extends Error {
  constructor() {
    super("SQLite 已有内容发生变化，请点击「刷新」加载新内容。");
  }
}

function snapshotSignature(
  home: string,
  ids: string[],
  payload: string,
): string {
  return createHmac("sha256", SNAPSHOT_KEY)
    .update(JSON.stringify([home, ids, payload]))
    .digest("base64url");
}

export function encodeSnapshot(
  home: string,
  ids: string[],
  snapshots: DatabaseSnapshot[],
): string {
  const payload = Buffer.from(JSON.stringify(snapshots)).toString("base64url");
  return `${payload}.${snapshotSignature(home, ids, payload)}`;
}

export function decodeSnapshot(
  revision: string,
  home: string,
  ids: string[],
): DatabaseSnapshot[] {
  if (revision.length > MAX_SNAPSHOT_TOKEN_LENGTH)
    throw new SupplementRevisionError();
  const [payload, signature, extra] = revision.split(".");
  if (
    !payload ||
    extra !== undefined ||
    signature !== snapshotSignature(home, ids, payload)
  )
    throw new SupplementRevisionError();
  try {
    const snapshots: DatabaseSnapshot[] = JSON.parse(
      Buffer.from(payload, "base64url").toString(),
    );
    if (!Array.isArray(snapshots) || snapshots.length !== DATABASES.length)
      throw new SupplementRevisionError();
    return snapshots;
  } catch {
    throw new SupplementRevisionError();
  }
}

export function saveTableSnapshot(
  context: TableReadContext,
  value: TableSnapshot,
): void {
  const { snapshot } = context.state;
  if (!snapshot) return;
  if (
    snapshot.expected &&
    snapshot.state.tables[context.table]?.digest !== value.digest
  )
    throw new SupplementRevisionError();
  snapshot.state.tables[context.table] = value;
}

export function schemaSnapshot(context: TableReadContext): void {
  const digest = createHash("sha256")
    .update(JSON.stringify(context.schema.rows))
    .digest("hex");
  saveTableSnapshot(context, { maxRowid: "0", digest });
}

function rowFingerprintValue(_key: string, value: unknown): unknown {
  if (typeof value === "bigint") return ["integer", String(value)];
  if (value instanceof Uint8Array)
    return ["bytes", Buffer.from(value).toString("base64")];
  return value;
}

function maximumRowid(
  context: TableReadContext,
  query: RelationQuery,
  rowid: string,
): string {
  const { database, table, state } = context;
  const statement = database.prepare(
    `SELECT COALESCE(MAX(${quoteIdentifier(rowid)}), 0) AS maximum FROM ${quoteIdentifier(table)} WHERE (${query.clauses.join(" OR ")})`,
  );
  statement.setReadBigInts(true);
  if (!state.snapshot?.expected)
    return String(statement.get(...query.values)?.maximum ?? 0);
  const maximum = state.snapshot.state.tables[table]?.maxRowid;
  if (maximum === undefined) throw new SupplementRevisionError();
  return maximum;
}

function tableDigest(
  context: TableReadContext,
  query: RelationQuery,
  rowid: string,
): string {
  const { database, table, schema } = context;
  const hash = createHash("sha256").update(JSON.stringify(schema.rows));
  const statement = database.prepare(
    `SELECT ${quoteIdentifier(rowid)}, * FROM ${quoteIdentifier(table)} WHERE ${query.clauses.join(" OR ")} ORDER BY ${quoteIdentifier(rowid)}`,
  );
  statement.setReadBigInts(true);
  // 逐行哈希完整原值，不把整份历史留在内存中。
  for (const row of statement.iterate(...query.values)) {
    hash.update(JSON.stringify(row, rowFingerprintValue));
    hash.update("\n");
  }
  return hash.digest("hex");
}

export function constrainSnapshot(
  context: TableReadContext,
  query: RelationQuery,
): void {
  const { table, schema, state } = context;
  if (!state.snapshot) return;
  const { rowid } = schema;
  if (!rowid) throw new Error("schema has no supported rowid column");
  const maximum = maximumRowid(context, query, rowid);
  const where = `(${query.clauses.join(" OR ")}) AND ${quoteIdentifier(rowid)} <= ?`;
  const bounded = {
    clauses: [where],
    values: [...query.values, BigInt(maximum)],
  };
  saveTableSnapshot(context, {
    maxRowid: maximum,
    digest: tableDigest(context, bounded, rowid),
  });
  if (table === "thread_turns" && schema.idColumn && schema.threadColumn)
    state.turnRelation = {
      id: schema.idColumn,
      thread: schema.threadColumn,
      rowid,
      maxRowid: maximum,
    };
  query.clauses.splice(0, query.clauses.length, where);
  query.values.push(BigInt(maximum));
}
