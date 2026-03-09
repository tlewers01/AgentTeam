import Database from "better-sqlite3";
import { resolve } from "path";
import { mkdirSync, existsSync } from "fs";
import { createHash } from "crypto";

// ── Types ──

export interface StoredFile {
  filePath: string;
  language: string;
  symbols: string; // JSON blob
  mtime: number;
  parseErrors: string | null;
  parsedAt: string;
}

export interface CallerRecord {
  callerFile: string;
  callerFunction: string;
  callerClass: string | null;
  calleeName: string;
  calleeModule: string | null;
  callType: string;
  lineNumber: number;
  callExpression: string;
}

export interface DocstringRecord {
  filePath: string;
  symbolName: string;
  symbolType: string;
  docstring: string;
  lineNumber: number;
}

export interface ConfigDefinition {
  filePath: string;
  key: string;
  value: string;
  line: number;
  sourceType: string;
}

export interface ConfigUsage {
  filePath: string;
  key: string;
  pattern: string;
  line: number;
  scope: string | null;
}

// ── Schema ──

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS ast_data (
  file_path TEXT PRIMARY KEY,
  language TEXT NOT NULL,
  symbols TEXT NOT NULL DEFAULT '{}',
  mtime REAL NOT NULL DEFAULT 0,
  parse_errors TEXT,
  parsed_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_language ON ast_data(language);
CREATE INDEX IF NOT EXISTS idx_mtime ON ast_data(mtime);
CREATE INDEX IF NOT EXISTS idx_parsed_at ON ast_data(parsed_at);

CREATE TABLE IF NOT EXISTS function_calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  caller_file TEXT NOT NULL,
  caller_function TEXT NOT NULL,
  caller_class TEXT,
  callee_name TEXT NOT NULL,
  callee_module TEXT,
  call_type TEXT NOT NULL DEFAULT 'function',
  line_number INTEGER NOT NULL,
  call_expression TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_callee_name ON function_calls(callee_name);
CREATE INDEX IF NOT EXISTS idx_caller_file ON function_calls(caller_file);
CREATE INDEX IF NOT EXISTS idx_caller_function ON function_calls(caller_function);
CREATE INDEX IF NOT EXISTS idx_call_type ON function_calls(call_type);

CREATE TABLE IF NOT EXISTS config_definitions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  file_path TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL DEFAULT '',
  line INTEGER NOT NULL DEFAULT 0,
  source_type TEXT NOT NULL DEFAULT 'env'
);

CREATE INDEX IF NOT EXISTS idx_config_key ON config_definitions(key);
CREATE INDEX IF NOT EXISTS idx_config_file ON config_definitions(file_path);

CREATE TABLE IF NOT EXISTS config_usages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  file_path TEXT NOT NULL,
  key TEXT NOT NULL,
  pattern TEXT NOT NULL DEFAULT '',
  line INTEGER NOT NULL DEFAULT 0,
  scope TEXT
);

CREATE TABLE IF NOT EXISTS project_metadata (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

const FTS_SQL = `
CREATE VIRTUAL TABLE IF NOT EXISTS docstrings_fts USING fts5(
  file_path,
  symbol_name,
  symbol_type UNINDEXED,
  docstring,
  line_number UNINDEXED,
  tokenize='porter unicode61'
);
`;

// ── Helper ──

export function generateProjectId(projectPath: string): string {
  const name = projectPath.split(/[/\\]/).pop() || "project";
  const sanitized = name.replace(/[^a-zA-Z0-9_-]/g, "_");
  const hash = createHash("sha256").update(projectPath).digest("hex").slice(0, 16);
  return `${sanitized}_${hash}`;
}

// ── Storage Class ──

/**
 * SQLite persistence for AST data. Per-project database.
 */
export class ASTStorage {
  private db: Database.Database;
  readonly dbPath: string;

  constructor(projectPath: string, cacheDir?: string) {
    const dir = cacheDir || resolve(projectPath, ".ast_cache");
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }

    const projectId = generateProjectId(projectPath);
    this.dbPath = resolve(dir, `${projectId}.db`);
    this.db = new Database(this.dbPath);

    // Performance settings
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("synchronous = NORMAL");

    // Create schema
    this.db.exec(SCHEMA_SQL);
    this.db.exec(FTS_SQL);
  }

  close(): void {
    this.db.close();
  }

  // ── File CRUD ──

  storeParsedFile(
    filePath: string,
    language: string,
    symbols: Record<string, unknown>,
    mtime: number,
    parseErrors?: string | null,
  ): void {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO ast_data (file_path, language, symbols, mtime, parse_errors, parsed_at)
      VALUES (?, ?, ?, ?, ?, datetime('now'))
    `);
    stmt.run(filePath, language, JSON.stringify(symbols), mtime, parseErrors || null);
  }

  getParsedFile(filePath: string): StoredFile | null {
    const row = this.db.prepare("SELECT * FROM ast_data WHERE file_path = ?").get(filePath) as
      | Record<string, unknown>
      | undefined;
    if (!row) return null;
    return {
      filePath: row.file_path as string,
      language: row.language as string,
      symbols: row.symbols as string,
      mtime: row.mtime as number,
      parseErrors: row.parse_errors as string | null,
      parsedAt: row.parsed_at as string,
    };
  }

  getAllFiles(language?: string): StoredFile[] {
    const sql = language
      ? "SELECT * FROM ast_data WHERE language = ? ORDER BY file_path"
      : "SELECT * FROM ast_data ORDER BY file_path";
    const rows = (language
      ? this.db.prepare(sql).all(language)
      : this.db.prepare(sql).all()) as Record<string, unknown>[];
    return rows.map((row) => ({
      filePath: row.file_path as string,
      language: row.language as string,
      symbols: row.symbols as string,
      mtime: row.mtime as number,
      parseErrors: row.parse_errors as string | null,
      parsedAt: row.parsed_at as string,
    }));
  }

  deleteFile(filePath: string): boolean {
    const result = this.db.prepare("DELETE FROM ast_data WHERE file_path = ?").run(filePath);
    // Also clean up related data
    this.db.prepare("DELETE FROM function_calls WHERE caller_file = ?").run(filePath);
    this.db.prepare("DELETE FROM docstrings_fts WHERE file_path = ?").run(filePath);
    this.db.prepare("DELETE FROM config_definitions WHERE file_path = ?").run(filePath);
    this.db.prepare("DELETE FROM config_usages WHERE file_path = ?").run(filePath);
    return result.changes > 0;
  }

  countIndexedFiles(): number {
    const row = this.db.prepare("SELECT COUNT(*) as count FROM ast_data").get() as Record<
      string,
      number
    >;
    return row.count;
  }

  /**
   * Check which files have changed by comparing mtimes.
   * Returns list of file paths that need re-indexing.
   */
  checkMtimeChanges(files: Array<{ path: string; mtime: number }>): string[] {
    const changed: string[] = [];
    const stmt = this.db.prepare("SELECT mtime FROM ast_data WHERE file_path = ?");

    for (const file of files) {
      const row = stmt.get(file.path) as { mtime: number } | undefined;
      if (!row || row.mtime !== file.mtime) {
        changed.push(file.path);
      }
    }
    return changed;
  }

  // ── Function Calls (Call Graph) ──

  storeFunctionCalls(filePath: string, calls: CallerRecord[]): void {
    // Delete existing calls for this file
    this.db.prepare("DELETE FROM function_calls WHERE caller_file = ?").run(filePath);

    if (calls.length === 0) return;

    const insert = this.db.prepare(`
      INSERT INTO function_calls
        (caller_file, caller_function, caller_class, callee_name, callee_module, call_type, line_number, call_expression)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const insertMany = this.db.transaction((items: CallerRecord[]) => {
      for (const c of items) {
        insert.run(
          c.callerFile,
          c.callerFunction,
          c.callerClass,
          c.calleeName,
          c.calleeModule,
          c.callType,
          c.lineNumber,
          c.callExpression,
        );
      }
    });

    insertMany(calls);
  }

  getCallers(functionName: string, limit = 100): CallerRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM function_calls WHERE callee_name = ? ORDER BY caller_file, line_number LIMIT ?`,
      )
      .all(functionName, limit) as Record<string, unknown>[];

    return rows.map((r) => ({
      callerFile: r.caller_file as string,
      callerFunction: r.caller_function as string,
      callerClass: r.caller_class as string | null,
      calleeName: r.callee_name as string,
      calleeModule: r.callee_module as string | null,
      callType: r.call_type as string,
      lineNumber: r.line_number as number,
      callExpression: r.call_expression as string,
    }));
  }

  getCallees(functionName: string, limit = 100): CallerRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM function_calls WHERE caller_function = ? ORDER BY caller_file, line_number LIMIT ?`,
      )
      .all(functionName, limit) as Record<string, unknown>[];

    return rows.map((r) => ({
      callerFile: r.caller_file as string,
      callerFunction: r.caller_function as string,
      callerClass: r.caller_class as string | null,
      calleeName: r.callee_name as string,
      calleeModule: r.callee_module as string | null,
      callType: r.call_type as string,
      lineNumber: r.line_number as number,
      callExpression: r.call_expression as string,
    }));
  }

  // ── Docstrings (FTS5) ──

  storeDocstrings(filePath: string, docstrings: DocstringRecord[]): void {
    this.db.prepare("DELETE FROM docstrings_fts WHERE file_path = ?").run(filePath);
    if (docstrings.length === 0) return;

    const insert = this.db.prepare(
      "INSERT INTO docstrings_fts (file_path, symbol_name, symbol_type, docstring, line_number) VALUES (?, ?, ?, ?, ?)",
    );

    const insertMany = this.db.transaction((items: DocstringRecord[]) => {
      for (const d of items) {
        insert.run(d.filePath, d.symbolName, d.symbolType, d.docstring, d.lineNumber);
      }
    });

    insertMany(docstrings);
  }

  searchDocstrings(
    query: string,
    limit = 50,
    symbolTypeFilter?: string,
  ): DocstringRecord[] {
    const sql = symbolTypeFilter
      ? `SELECT *, rank FROM docstrings_fts WHERE docstrings_fts MATCH ? AND symbol_type = ? ORDER BY rank LIMIT ?`
      : `SELECT *, rank FROM docstrings_fts WHERE docstrings_fts MATCH ? ORDER BY rank LIMIT ?`;

    const rows = (
      symbolTypeFilter
        ? this.db.prepare(sql).all(query, symbolTypeFilter, limit)
        : this.db.prepare(sql).all(query, limit)
    ) as Record<string, unknown>[];

    return rows.map((r) => ({
      filePath: r.file_path as string,
      symbolName: r.symbol_name as string,
      symbolType: r.symbol_type as string,
      docstring: r.docstring as string,
      lineNumber: r.line_number as number,
    }));
  }

  // ── Config ──

  storeConfigDefinitions(filePath: string, defs: ConfigDefinition[]): void {
    this.db.prepare("DELETE FROM config_definitions WHERE file_path = ?").run(filePath);
    if (defs.length === 0) return;

    const insert = this.db.prepare(
      "INSERT INTO config_definitions (file_path, key, value, line, source_type) VALUES (?, ?, ?, ?, ?)",
    );
    const insertMany = this.db.transaction((items: ConfigDefinition[]) => {
      for (const d of items) {
        insert.run(d.filePath, d.key, d.value, d.line, d.sourceType);
      }
    });
    insertMany(defs);
  }

  storeConfigUsages(filePath: string, usages: ConfigUsage[]): void {
    this.db.prepare("DELETE FROM config_usages WHERE file_path = ?").run(filePath);
    if (usages.length === 0) return;

    const insert = this.db.prepare(
      "INSERT INTO config_usages (file_path, key, pattern, line, scope) VALUES (?, ?, ?, ?, ?)",
    );
    const insertMany = this.db.transaction((items: ConfigUsage[]) => {
      for (const u of items) {
        insert.run(u.filePath, u.key, u.pattern, u.line, u.scope);
      }
    });
    insertMany(usages);
  }

  // ── Metadata ──

  setMetadata(key: string, value: string): void {
    this.db
      .prepare(
        "INSERT OR REPLACE INTO project_metadata (key, value, updated_at) VALUES (?, ?, datetime('now'))",
      )
      .run(key, value);
  }

  getMetadata(key: string): string | null {
    const row = this.db.prepare("SELECT value FROM project_metadata WHERE key = ?").get(key) as
      | { value: string }
      | undefined;
    return row?.value ?? null;
  }

  // ── Bulk operations ──

  /**
   * Store multiple parsed files in a single transaction.
   */
  storeParsedFileBatch(
    files: Array<{
      filePath: string;
      language: string;
      symbols: Record<string, unknown>;
      mtime: number;
      parseErrors?: string | null;
    }>,
  ): void {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO ast_data (file_path, language, symbols, mtime, parse_errors, parsed_at)
      VALUES (?, ?, ?, ?, ?, datetime('now'))
    `);

    const batch = this.db.transaction(
      (
        items: Array<{
          filePath: string;
          language: string;
          symbols: Record<string, unknown>;
          mtime: number;
          parseErrors?: string | null;
        }>,
      ) => {
        for (const f of items) {
          stmt.run(f.filePath, f.language, JSON.stringify(f.symbols), f.mtime, f.parseErrors || null);
        }
      },
    );

    batch(files);
  }
}
