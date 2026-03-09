import { execSync } from "child_process";
import { readFileSync, statSync } from "fs";
import { resolve, relative } from "path";
import { ASTStorage, type CallerRecord, type DocstringRecord } from "./storage.js";
import {
  registerAllParsers,
  getParserForFile,
  isSupportedFile,
} from "./parsers/index.js";
import type { ParsedFile } from "./parsers/base-parser.js";

// ── Types ──

export interface IndexProgress {
  phase: "discovery" | "parsing" | "storing" | "done";
  total: number;
  completed: number;
  currentFile?: string;
  errors: string[];
}

export type ProgressCallback = (progress: IndexProgress) => void;

export interface IndexResult {
  totalFiles: number;
  parsedFiles: number;
  skippedFiles: number;
  errors: Array<{ file: string; error: string }>;
  durationMs: number;
}

// ── Helpers ──

/**
 * Use `git ls-files` to discover tracked files, falling back to a basic walk.
 */
function discoverFiles(projectPath: string): string[] {
  try {
    const output = execSync("git ls-files --cached --others --exclude-standard", {
      cwd: projectPath,
      encoding: "utf-8",
      maxBuffer: 50 * 1024 * 1024,
    });
    return output
      .split("\n")
      .map((f) => f.trim())
      .filter(Boolean)
      .map((f) => resolve(projectPath, f));
  } catch {
    // Not a git repo or git not available — return empty (caller can extend later)
    return [];
  }
}

/**
 * Get file modification time in milliseconds.
 */
function getFileMtime(filePath: string): number {
  try {
    return statSync(filePath).mtimeMs;
  } catch {
    return 0;
  }
}

// ── Indexer ──

/**
 * Index a project directory: discover files, parse supported languages, store AST data.
 */
export async function indexProject(
  projectPath: string,
  options?: {
    onProgress?: ProgressCallback;
    forceReindex?: boolean;
    concurrency?: number;
    cacheDir?: string;
  },
): Promise<IndexResult> {
  const startTime = Date.now();
  const onProgress = options?.onProgress;
  const concurrency = options?.concurrency ?? 8;

  // Ensure parsers are registered
  registerAllParsers();

  // Open storage
  const storage = new ASTStorage(projectPath, options?.cacheDir);
  const errors: Array<{ file: string; error: string }> = [];

  try {
    // Phase 1: Discovery
    onProgress?.({
      phase: "discovery",
      total: 0,
      completed: 0,
      errors: [],
    });

    const allFiles = discoverFiles(projectPath);
    const supportedFiles = allFiles.filter(isSupportedFile);

    // Phase 2: Determine which files need parsing (mtime check)
    let filesToParse: string[];
    if (options?.forceReindex) {
      filesToParse = supportedFiles;
    } else {
      const fileEntries = supportedFiles.map((f) => ({
        path: f,
        mtime: getFileMtime(f),
      }));
      filesToParse = storage.checkMtimeChanges(fileEntries);
    }

    const totalFiles = supportedFiles.length;
    const skippedFiles = totalFiles - filesToParse.length;

    onProgress?.({
      phase: "parsing",
      total: filesToParse.length,
      completed: 0,
      errors: [],
    });

    // Phase 3: Parse files in batches
    let completed = 0;
    const batchSize = concurrency;

    for (let i = 0; i < filesToParse.length; i += batchSize) {
      const batch = filesToParse.slice(i, i + batchSize);

      // Parse batch in parallel
      const results = await Promise.allSettled(
        batch.map(async (filePath) => {
          const parser = await getParserForFile(filePath);
          if (!parser) return null;

          const source = readFileSync(filePath, "utf-8");
          const mtime = getFileMtime(filePath);
          const parsed = parser.parse(filePath, source);

          return { filePath, mtime, parsed };
        }),
      );

      // Phase 4: Store results
      const batchData: Array<{
        filePath: string;
        language: string;
        symbols: Record<string, unknown>;
        mtime: number;
        parseErrors?: string | null;
      }> = [];

      for (const result of results) {
        if (result.status === "rejected") {
          errors.push({ file: "unknown", error: String(result.reason) });
          continue;
        }
        const val = result.value;
        if (!val) continue;

        const { filePath, mtime, parsed } = val;

        batchData.push({
          filePath,
          language: parsed.language,
          symbols: parsedFileToSymbols(parsed),
          mtime,
          parseErrors: parsed.errors.length > 0 ? parsed.errors.join("; ") : null,
        });

        // Store call graph
        if (parsed.functionCalls.length > 0) {
          const callerRecords: CallerRecord[] = parsed.functionCalls.map((c) => ({
            callerFile: filePath,
            callerFunction: c.callerFunction,
            callerClass: c.callerClass ?? null,
            calleeName: c.calleeName,
            calleeModule: c.calleeModule ?? null,
            callType: c.callType,
            lineNumber: c.lineNumber,
            callExpression: c.callExpression,
          }));
          storage.storeFunctionCalls(filePath, callerRecords);
        }

        // Store docstrings
        if (parsed.docstrings.length > 0) {
          const docRecords: DocstringRecord[] = parsed.docstrings.map((d) => ({
            filePath,
            symbolName: d.symbolName,
            symbolType: d.symbolType,
            docstring: d.docstring,
            lineNumber: d.lineNumber,
          }));
          storage.storeDocstrings(filePath, docRecords);
        }
      }

      // Bulk store AST data
      if (batchData.length > 0) {
        storage.storeParsedFileBatch(batchData);
      }

      completed += batch.length;
      onProgress?.({
        phase: "storing",
        total: filesToParse.length,
        completed,
        currentFile: batch[batch.length - 1],
        errors: errors.map((e) => `${e.file}: ${e.error}`),
      });
    }

    // Update project metadata
    storage.setMetadata("last_indexed", new Date().toISOString());
    storage.setMetadata("project_path", projectPath);
    storage.setMetadata("total_files", String(totalFiles));

    onProgress?.({
      phase: "done",
      total: filesToParse.length,
      completed: filesToParse.length,
      errors: errors.map((e) => `${e.file}: ${e.error}`),
    });

    return {
      totalFiles,
      parsedFiles: filesToParse.length - errors.length,
      skippedFiles,
      errors,
      durationMs: Date.now() - startTime,
    };
  } finally {
    storage.close();
  }
}

/**
 * Convert a ParsedFile to a symbols JSON blob for storage.
 */
function parsedFileToSymbols(parsed: ParsedFile): Record<string, unknown> {
  return {
    functions: parsed.functions.map((f) => ({
      name: f.name,
      lineStart: f.lineStart,
      lineEnd: f.lineEnd,
      params: f.params,
      isAsync: f.isAsync,
    })),
    classes: parsed.classes.map((c) => ({
      name: c.name,
      lineStart: c.lineStart,
      lineEnd: c.lineEnd,
      baseClasses: c.baseClasses,
      methods: c.methods.map((m) => ({
        name: m.name,
        lineStart: m.lineStart,
        lineEnd: m.lineEnd,
        params: m.params,
      })),
    })),
    imports: parsed.imports.map((i) => ({
      module: i.module,
      symbols: i.symbols,
      line: i.line,
    })),
  };
}

/**
 * Re-index a single file (for file watcher / incremental updates).
 */
export async function indexSingleFile(
  projectPath: string,
  filePath: string,
  cacheDir?: string,
): Promise<ParsedFile | null> {
  registerAllParsers();

  if (!isSupportedFile(filePath)) return null;

  const parser = await getParserForFile(filePath);
  if (!parser) return null;

  const source = readFileSync(filePath, "utf-8");
  const mtime = getFileMtime(filePath);
  const parsed = parser.parse(filePath, source);

  const storage = new ASTStorage(projectPath, cacheDir);
  try {
    storage.storeParsedFile(
      filePath,
      parsed.language,
      parsedFileToSymbols(parsed),
      mtime,
      parsed.errors.length > 0 ? parsed.errors.join("; ") : null,
    );

    if (parsed.functionCalls.length > 0) {
      storage.storeFunctionCalls(
        filePath,
        parsed.functionCalls.map((c) => ({
          callerFile: filePath,
          callerFunction: c.callerFunction,
          callerClass: c.callerClass ?? null,
          calleeName: c.calleeName,
          calleeModule: c.calleeModule ?? null,
          callType: c.callType,
          lineNumber: c.lineNumber,
          callExpression: c.callExpression,
        })),
      );
    }

    if (parsed.docstrings.length > 0) {
      storage.storeDocstrings(
        filePath,
        parsed.docstrings.map((d) => ({
          filePath,
          symbolName: d.symbolName,
          symbolType: d.symbolType,
          docstring: d.docstring,
          lineNumber: d.lineNumber,
        })),
      );
    }

    return parsed;
  } finally {
    storage.close();
  }
}

/**
 * Remove a file from the index.
 */
export function removeFileFromIndex(
  projectPath: string,
  filePath: string,
  cacheDir?: string,
): boolean {
  const storage = new ASTStorage(projectPath, cacheDir);
  try {
    return storage.deleteFile(filePath);
  } finally {
    storage.close();
  }
}
