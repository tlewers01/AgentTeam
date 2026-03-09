import { watch, type FSWatcher } from "fs";
import { resolve, extname } from "path";
import { isSupportedFile, registerAllParsers } from "./parsers/index.js";
import { indexSingleFile, removeFileFromIndex } from "./indexer.js";

export interface WatcherOptions {
  projectPath: string;
  cacheDir?: string;
  debounceMs?: number;
  onIndexed?: (filePath: string) => void;
  onRemoved?: (filePath: string) => void;
  onError?: (filePath: string, error: Error) => void;
}

/**
 * Watches a project directory for file changes and incrementally re-indexes.
 * Uses Node's built-in fs.watch (recursive on Windows/macOS).
 */
export class ASTFileWatcher {
  private watcher: FSWatcher | null = null;
  private debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly debounceMs: number;
  private readonly opts: WatcherOptions;

  constructor(opts: WatcherOptions) {
    this.opts = opts;
    this.debounceMs = opts.debounceMs ?? 500;
    registerAllParsers();
  }

  start(): void {
    if (this.watcher) return;

    this.watcher = watch(
      this.opts.projectPath,
      { recursive: true },
      (eventType, filename) => {
        if (!filename) return;
        const fullPath = resolve(this.opts.projectPath, filename);

        // Skip non-supported files
        if (!isSupportedFile(fullPath)) return;

        // Skip common non-source directories
        if (this.shouldIgnore(filename)) return;

        // Debounce rapid changes to the same file
        const existing = this.debounceTimers.get(fullPath);
        if (existing) clearTimeout(existing);

        this.debounceTimers.set(
          fullPath,
          setTimeout(() => {
            this.debounceTimers.delete(fullPath);
            this.handleChange(eventType, fullPath);
          }, this.debounceMs),
        );
      },
    );
  }

  stop(): void {
    if (this.watcher) {
      this.watcher.close();
      this.watcher = null;
    }
    for (const timer of this.debounceTimers.values()) {
      clearTimeout(timer);
    }
    this.debounceTimers.clear();
  }

  get isRunning(): boolean {
    return this.watcher !== null;
  }

  private shouldIgnore(relativePath: string): boolean {
    const ignoreDirs = [
      "node_modules",
      ".git",
      "__pycache__",
      ".venv",
      "dist",
      "build",
      ".ast_cache",
      ".next",
      "coverage",
    ];
    return ignoreDirs.some(
      (dir) => relativePath.includes(`${dir}/`) || relativePath.includes(`${dir}\\`),
    );
  }

  private async handleChange(eventType: string, filePath: string): Promise<void> {
    try {
      if (eventType === "rename") {
        // File may have been deleted or created
        try {
          const parsed = await indexSingleFile(
            this.opts.projectPath,
            filePath,
            this.opts.cacheDir,
          );
          if (parsed) {
            this.opts.onIndexed?.(filePath);
          }
        } catch {
          // File was likely deleted
          const removed = removeFileFromIndex(
            this.opts.projectPath,
            filePath,
            this.opts.cacheDir,
          );
          if (removed) {
            this.opts.onRemoved?.(filePath);
          }
        }
      } else {
        // "change" event — file was modified
        const parsed = await indexSingleFile(
          this.opts.projectPath,
          filePath,
          this.opts.cacheDir,
        );
        if (parsed) {
          this.opts.onIndexed?.(filePath);
        }
      }
    } catch (err) {
      this.opts.onError?.(filePath, err instanceof Error ? err : new Error(String(err)));
    }
  }
}
