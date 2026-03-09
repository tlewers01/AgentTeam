import { ASTStorage } from "./storage.js";
import {
  registerAllParsers,
  isSupportedFile,
  getSupportedExtensions,
  getLanguageForFile,
} from "./parsers/index.js";
import {
  indexProject,
  indexSingleFile,
  removeFileFromIndex,
  type IndexResult,
  type IndexProgress,
  type ProgressCallback,
} from "./indexer.js";
import type {
  ParsedFile,
  FunctionDef,
  ClassDef,
  ImportDef,
  CallSite,
} from "./parsers/base-parser.js";
import type { CallerRecord, DocstringRecord } from "./storage.js";

// ── Types ──

export interface SymbolMatch {
  filePath: string;
  name: string;
  type: "function" | "class" | "method" | "import";
  lineStart: number;
  lineEnd?: number;
  params?: string[];
  className?: string;
}

export interface FileStructure {
  filePath: string;
  language: string;
  functions: FunctionDef[];
  classes: ClassDef[];
  imports: ImportDef[];
  errors: string[];
}

export interface DependencyInfo {
  filePath: string;
  imports: ImportDef[];
  importedBy: string[];
}

// ── Service ──

/**
 * High-level AST service providing query APIs over indexed project data.
 */
export class ASTService {
  private storage: ASTStorage;
  readonly projectPath: string;

  constructor(projectPath: string, cacheDir?: string) {
    registerAllParsers();
    this.projectPath = projectPath;
    this.storage = new ASTStorage(projectPath, cacheDir);
  }

  close(): void {
    this.storage.close();
  }

  // ── Indexing ──

  async index(options?: {
    onProgress?: ProgressCallback;
    forceReindex?: boolean;
    concurrency?: number;
  }): Promise<IndexResult> {
    // Close current storage so indexProject can open its own
    this.storage.close();
    try {
      return await indexProject(this.projectPath, {
        ...options,
        cacheDir: this.cacheDir,
      });
    } finally {
      // Re-open storage after indexing
      this.storage = new ASTStorage(this.projectPath, this.cacheDir);
    }
  }

  async indexFile(filePath: string): Promise<ParsedFile | null> {
    this.storage.close();
    try {
      return await indexSingleFile(this.projectPath, filePath, this.cacheDir);
    } finally {
      this.storage = new ASTStorage(this.projectPath, this.cacheDir);
    }
  }

  removeFile(filePath: string): boolean {
    return this.storage.deleteFile(filePath);
  }

  // ── Queries ──

  /**
   * Find symbols matching a name across the project.
   */
  findSymbol(name: string, options?: { type?: "function" | "class" | "method" }): SymbolMatch[] {
    const files = this.storage.getAllFiles();
    const matches: SymbolMatch[] = [];
    const nameLower = name.toLowerCase();

    for (const file of files) {
      const symbols = JSON.parse(file.symbols) as {
        functions?: Array<{ name: string; lineStart: number; lineEnd: number; params?: string[] }>;
        classes?: Array<{
          name: string;
          lineStart: number;
          lineEnd: number;
          methods?: Array<{ name: string; lineStart: number; lineEnd: number; params?: string[] }>;
        }>;
      };

      // Search functions
      if (!options?.type || options.type === "function") {
        for (const fn of symbols.functions ?? []) {
          if (fn.name.toLowerCase().includes(nameLower)) {
            matches.push({
              filePath: file.filePath,
              name: fn.name,
              type: "function",
              lineStart: fn.lineStart,
              lineEnd: fn.lineEnd,
              params: fn.params,
            });
          }
        }
      }

      // Search classes
      if (!options?.type || options.type === "class") {
        for (const cls of symbols.classes ?? []) {
          if (cls.name.toLowerCase().includes(nameLower)) {
            matches.push({
              filePath: file.filePath,
              name: cls.name,
              type: "class",
              lineStart: cls.lineStart,
              lineEnd: cls.lineEnd,
            });
          }
        }
      }

      // Search methods
      if (!options?.type || options.type === "method") {
        for (const cls of symbols.classes ?? []) {
          for (const method of cls.methods ?? []) {
            if (method.name.toLowerCase().includes(nameLower)) {
              matches.push({
                filePath: file.filePath,
                name: method.name,
                type: "method",
                lineStart: method.lineStart,
                lineEnd: method.lineEnd,
                params: method.params,
                className: cls.name,
              });
            }
          }
        }
      }
    }

    return matches;
  }

  /**
   * Get the full structure of a file from the index.
   */
  getFileStructure(filePath: string): FileStructure | null {
    const stored = this.storage.getParsedFile(filePath);
    if (!stored) return null;

    const symbols = JSON.parse(stored.symbols) as {
      functions?: FunctionDef[];
      classes?: ClassDef[];
      imports?: ImportDef[];
    };

    return {
      filePath: stored.filePath,
      language: stored.language,
      functions: symbols.functions ?? [],
      classes: symbols.classes ?? [],
      imports: symbols.imports ?? [],
      errors: stored.parseErrors ? stored.parseErrors.split("; ") : [],
    };
  }

  /**
   * Get all callers of a function/method name.
   */
  getCallers(functionName: string, limit?: number): CallerRecord[] {
    return this.storage.getCallers(functionName, limit);
  }

  /**
   * Get all functions called by a given function.
   */
  getCallees(functionName: string, limit?: number): CallerRecord[] {
    return this.storage.getCallees(functionName, limit);
  }

  /**
   * Get dependency info for a file (what it imports + what imports it).
   */
  getDependencies(filePath: string): DependencyInfo | null {
    const structure = this.getFileStructure(filePath);
    if (!structure) return null;

    // Find files that import this file's module
    const importedBy: string[] = [];
    const allFiles = this.storage.getAllFiles();
    const fileName = filePath.split(/[/\\]/).pop()?.replace(/\.\w+$/, "") ?? "";

    for (const file of allFiles) {
      if (file.filePath === filePath) continue;
      const symbols = JSON.parse(file.symbols) as {
        imports?: Array<{ module: string }>;
      };
      for (const imp of symbols.imports ?? []) {
        if (imp.module.includes(fileName)) {
          importedBy.push(file.filePath);
          break;
        }
      }
    }

    return {
      filePath,
      imports: structure.imports,
      importedBy,
    };
  }

  /**
   * Full-text search over docstrings.
   */
  searchDocstrings(query: string, limit?: number): DocstringRecord[] {
    return this.storage.searchDocstrings(query, limit);
  }

  /**
   * Get index statistics.
   */
  getStats(): {
    totalFiles: number;
    supportedExtensions: string[];
    lastIndexed: string | null;
  } {
    return {
      totalFiles: this.storage.countIndexedFiles(),
      supportedExtensions: getSupportedExtensions(),
      lastIndexed: this.storage.getMetadata("last_indexed"),
    };
  }

  // ── Utilities ──

  private get cacheDir(): string | undefined {
    // Let storage use default (.ast_cache in project root)
    return undefined;
  }
}

// Re-export key types and functions
export {
  indexProject,
  indexSingleFile,
  removeFileFromIndex,
  isSupportedFile,
  getSupportedExtensions,
  getLanguageForFile,
  registerAllParsers,
};
export type {
  IndexResult,
  IndexProgress,
  ProgressCallback,
  ParsedFile,
  FunctionDef,
  ClassDef,
  ImportDef,
  CallSite,
  CallerRecord,
  DocstringRecord,
};
