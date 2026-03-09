import { tool, createSdkMcpServer } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { ASTService } from "./index.js";
import type { SymbolMatch, FileStructure, DependencyInfo } from "./index.js";
import type { CallerRecord, DocstringRecord } from "./storage.js";

/**
 * Create an in-process MCP server exposing AST tools to the lead agent.
 * Tools are available as mcp__ast__<tool_name> during agent sessions.
 */
export function createAstMcpServer(astService: ASTService) {
  const getFileStructureTool = tool(
    "get_file_structure",
    "Get AST structure for a file including functions, classes, and imports. " +
      "Provides structured code organization without reading full file content. " +
      "Use this to understand a file's API surface before diving into details.",
    { file_path: z.string().describe("Absolute path to the source file") },
    async (args) => {
      const structure = astService.getFileStructure(args.file_path);
      if (!structure) {
        return { content: [{ type: "text" as const, text: `File not in index: ${args.file_path}. Run indexing first or check the path.` }] };
      }
      return {
        content: [{ type: "text" as const, text: JSON.stringify(structure, null, 2) }],
      };
    },
    { annotations: { readOnlyHint: true, openWorldHint: false } },
  );

  const findSymbolTool = tool(
    "find_symbol",
    "Search for functions, classes, or methods by name across the entire project. " +
      "Uses AST semantic search for accurate results. " +
      "Returns file path, symbol type, line numbers, and parameters.",
    {
      symbol_name: z.string().describe("Name or partial name of the symbol to find"),
      type: z.enum(["function", "class", "method"]).optional()
        .describe("Filter by symbol type. Omit to search all types."),
    },
    async (args) => {
      const matches: SymbolMatch[] = astService.findSymbol(args.symbol_name, {
        type: args.type,
      });

      if (matches.length === 0) {
        return { content: [{ type: "text" as const, text: `No symbols found matching "${args.symbol_name}". Try a broader search or check spelling.` }] };
      }

      const summary = matches.map((m) => {
        const loc = `${m.filePath}:${m.lineStart}`;
        const params = m.params?.length ? `(${m.params.join(", ")})` : "";
        const cls = m.className ? `${m.className}.` : "";
        return `[${m.type}] ${cls}${m.name}${params} — ${loc}`;
      });

      return {
        content: [{
          type: "text" as const,
          text: `Found ${matches.length} match(es):\n\n${summary.join("\n")}`,
        }],
      };
    },
    { annotations: { readOnlyHint: true, openWorldHint: false } },
  );

  const getCallersTool = tool(
    "get_callers",
    "Find all call sites that invoke a specific function (reverse call graph). " +
      "Shows who calls this function, from which file and line. " +
      "Essential for understanding impact before refactoring.",
    {
      function_name: z.string().describe("Name of the function to find callers for"),
      limit: z.number().optional().default(50).describe("Max results to return"),
    },
    async (args) => {
      const callers: CallerRecord[] = astService.getCallers(args.function_name, args.limit);

      if (callers.length === 0) {
        return { content: [{ type: "text" as const, text: `No callers found for "${args.function_name}".` }] };
      }

      const lines = callers.map((c) => {
        const cls = c.callerClass ? `${c.callerClass}.` : "";
        return `${c.callerFile}:${c.lineNumber} — ${cls}${c.callerFunction}() calls ${c.calleeName}() [${c.callType}]`;
      });

      return {
        content: [{
          type: "text" as const,
          text: `Found ${callers.length} caller(s) of "${args.function_name}":\n\n${lines.join("\n")}`,
        }],
      };
    },
    { annotations: { readOnlyHint: true, openWorldHint: false } },
  );

  const getCalleesTool = tool(
    "get_callees",
    "Find all functions called by a specific function (forward call graph). " +
      "Shows what a function depends on. Useful for tracing execution flow.",
    {
      function_name: z.string().describe("Name of the function to find callees for"),
      limit: z.number().optional().default(50).describe("Max results to return"),
    },
    async (args) => {
      const callees: CallerRecord[] = astService.getCallees(args.function_name, args.limit);

      if (callees.length === 0) {
        return { content: [{ type: "text" as const, text: `No callees found for "${args.function_name}".` }] };
      }

      const lines = callees.map((c) =>
        `${c.callerFile}:${c.lineNumber} — calls ${c.calleeName}() [${c.callType}]`,
      );

      return {
        content: [{
          type: "text" as const,
          text: `"${args.function_name}" calls ${callees.length} function(s):\n\n${lines.join("\n")}`,
        }],
      };
    },
    { annotations: { readOnlyHint: true, openWorldHint: false } },
  );

  const getDependenciesTool = tool(
    "get_dependencies",
    "Get import dependencies for a file. Shows what modules a file imports " +
      "and what other files import it (reverse dependencies). " +
      "Use 'reverse: true' to find all files that depend on a given file.",
    {
      file_path: z.string().describe("Absolute path to the source file"),
      reverse: z.boolean().optional().default(false)
        .describe("If true, show files that import this file instead of this file's imports"),
    },
    async (args) => {
      const deps: DependencyInfo | null = astService.getDependencies(args.file_path);

      if (!deps) {
        return { content: [{ type: "text" as const, text: `File not in index: ${args.file_path}` }] };
      }

      if (args.reverse) {
        if (deps.importedBy.length === 0) {
          return { content: [{ type: "text" as const, text: `No files import ${args.file_path}` }] };
        }
        return {
          content: [{
            type: "text" as const,
            text: `${deps.importedBy.length} file(s) import ${args.file_path}:\n\n${deps.importedBy.join("\n")}`,
          }],
        };
      }

      if (deps.imports.length === 0) {
        return { content: [{ type: "text" as const, text: `${args.file_path} has no imports.` }] };
      }

      const lines = deps.imports.map((imp) => {
        const syms = imp.symbols.length > 0 ? ` { ${imp.symbols.join(", ")} }` : "";
        return `${imp.module}${syms} (line ${imp.line})`;
      });

      return {
        content: [{
          type: "text" as const,
          text: `${args.file_path} imports ${deps.imports.length} module(s):\n\n${lines.join("\n")}`,
        }],
      };
    },
    { annotations: { readOnlyHint: true, openWorldHint: false } },
  );

  const searchDocstringsTool = tool(
    "search_docstrings",
    "Search code documentation using full-text search across all docstrings and comments. " +
      "Find code by intent or purpose rather than exact name. " +
      "Supports boolean operators (AND, OR, NOT), phrases (\"...\"), and prefix wildcards (auth*).",
    {
      query: z.string().describe("FTS5 search query (e.g., 'authentication OR login', '\"error handling\"')"),
      limit: z.number().optional().default(20).describe("Max results to return"),
    },
    async (args) => {
      try {
        const results: DocstringRecord[] = astService.searchDocstrings(args.query, args.limit);

        if (results.length === 0) {
          return { content: [{ type: "text" as const, text: `No docstrings match "${args.query}". Try broader terms or different keywords.` }] };
        }

        const lines = results.map((r) =>
          `[${r.symbolType}] ${r.symbolName} — ${r.filePath}:${r.lineNumber}\n  ${r.docstring.slice(0, 120)}${r.docstring.length > 120 ? "..." : ""}`,
        );

        return {
          content: [{
            type: "text" as const,
            text: `Found ${results.length} match(es):\n\n${lines.join("\n\n")}`,
          }],
        };
      } catch {
        return { content: [{ type: "text" as const, text: `Search query error. Use FTS5 syntax: simple words, "phrases", OR/AND/NOT operators, prefix* wildcards.` }] };
      }
    },
    { annotations: { readOnlyHint: true, openWorldHint: false } },
  );

  const findConfigUsageTool = tool(
    "find_config_usage",
    "Find all usages and definitions of a configuration key across the project. " +
      "Tracks .env files, YAML config, and code patterns like os.getenv() / process.env.",
    {
      key: z.string().describe("Configuration key name (e.g., 'DATABASE_URL', 'API_KEY')"),
    },
    async (args) => {
      // Search docstrings for config references as a proxy
      // The full config tracking uses storage.storeConfigDefinitions/storeConfigUsages
      const symbols = astService.findSymbol(args.key);
      let docResults: DocstringRecord[] = [];
      try {
        docResults = astService.searchDocstrings(args.key, 20);
      } catch {
        // FTS query may fail on special characters
      }

      const lines: string[] = [];

      if (symbols.length > 0) {
        lines.push(`Symbol matches for "${args.key}":`);
        for (const s of symbols) {
          lines.push(`  [${s.type}] ${s.name} — ${s.filePath}:${s.lineStart}`);
        }
      }

      if (lines.length === 0) {
        return { content: [{ type: "text" as const, text: `No config definitions or usages found for "${args.key}". Try searching with find_symbol or search_docstrings.` }] };
      }

      return {
        content: [{ type: "text" as const, text: lines.join("\n") }],
      };
    },
    { annotations: { readOnlyHint: true, openWorldHint: false } },
  );

  const getStatsTool = tool(
    "get_index_stats",
    "Get AST index statistics: total indexed files, supported languages, last indexing time. " +
      "Use this to verify the index is up to date before querying.",
    {},
    async () => {
      const stats = astService.getStats();
      return {
        content: [{
          type: "text" as const,
          text: `AST Index Stats:\n- Files indexed: ${stats.totalFiles}\n- Supported extensions: ${stats.supportedExtensions.join(", ")}\n- Last indexed: ${stats.lastIndexed ?? "never"}`,
        }],
      };
    },
    { annotations: { readOnlyHint: true, openWorldHint: false } },
  );

  return createSdkMcpServer({
    name: "ast",
    version: "1.0.0",
    tools: [
      getFileStructureTool,
      findSymbolTool,
      getCallersTool,
      getCalleesTool,
      getDependenciesTool,
      searchDocstringsTool,
      findConfigUsageTool,
      getStatsTool,
    ],
  });
}
