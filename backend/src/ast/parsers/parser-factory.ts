import type { LanguageParser } from "./base-parser.js";
import type { TreeSitterParser } from "./tree-sitter-base.js";

type ParserConstructor = new () => TreeSitterParser;

interface ParserEntry {
  Ctor: ParserConstructor;
  instance: TreeSitterParser | null;
}

// ── Global registry ──

const registry = new Map<string, ParserEntry>();

/**
 * Register a parser class for a set of file extensions.
 */
export function registerParser(
  Ctor: ParserConstructor,
  extensions: string[],
): void {
  const entry: ParserEntry = { Ctor, instance: null };
  for (const ext of extensions) {
    const normalized = ext.startsWith(".") ? ext : `.${ext}`;
    registry.set(normalized, entry);
  }
}

/**
 * Get a parser instance for a file path. Returns null if unsupported.
 * Lazily instantiates parsers on first use.
 */
export async function getParserForFile(
  filePath: string,
): Promise<LanguageParser | null> {
  const ext = getExtension(filePath);
  const entry = registry.get(ext);
  if (!entry) return null;

  if (!entry.instance) {
    entry.instance = new entry.Ctor();
    await entry.instance.ensureReady();
  }

  return entry.instance;
}

/**
 * Check if a file can be parsed.
 */
export function isSupportedFile(filePath: string): boolean {
  return registry.has(getExtension(filePath));
}

/**
 * Get all supported file extensions.
 */
export function getSupportedExtensions(): string[] {
  return [...new Set(registry.keys())];
}

// ── Language detection by extension ──

const EXTENSION_TO_LANGUAGE: Record<string, string> = {
  // Core languages
  ".py": "python",
  ".js": "javascript",
  ".jsx": "javascript",
  ".ts": "typescript",
  ".tsx": "typescript",
  ".cs": "csharp",
  ".go": "go",
  ".rs": "rust",
  ".java": "java",
  ".rb": "ruby",
  ".php": "php",
  ".kt": "kotlin",
  ".kts": "kotlin",
  ".swift": "swift",
  ".dart": "dart",
  ".scala": "scala",
  ".sc": "scala",
  ".lua": "lua",
  ".zig": "zig",
  ".ex": "elixir",
  ".exs": "elixir",
  ".c": "c",
  ".h": "c",
  ".cpp": "cpp",
  ".cc": "cpp",
  ".cxx": "cpp",
  ".hpp": "cpp",
  ".hxx": "cpp",
  ".m": "objc",
  ".mm": "objc",
  // Scripting / shell
  ".sh": "bash",
  ".bash": "bash",
  // Web / markup / config
  ".css": "css",
  ".html": "html",
  ".htm": "html",
  ".vue": "vue",
  ".json": "json",
  ".toml": "toml",
  ".yaml": "yaml",
  ".yml": "yaml",
  // Functional / niche
  ".elm": "elm",
  ".ml": "ocaml",
  ".mli": "ocaml",
  ".sol": "solidity",
};

export function getLanguageForFile(filePath: string): string | null {
  return EXTENSION_TO_LANGUAGE[getExtension(filePath)] ?? null;
}

function getExtension(filePath: string): string {
  const dot = filePath.lastIndexOf(".");
  return dot >= 0 ? filePath.slice(dot).toLowerCase() : "";
}
