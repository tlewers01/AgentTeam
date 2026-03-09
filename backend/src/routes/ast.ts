import type { FastifyInstance } from "fastify";
import {
  ASTService,
  type IndexResult,
  type SymbolMatch,
  type FileStructure,
  type DependencyInfo,
} from "../ast/index.js";
import type { CallerRecord, DocstringRecord } from "../ast/storage.js";

/**
 * In-memory map of project path → ASTService instance.
 * Services are created lazily on first use.
 */
const services = new Map<string, ASTService>();

function getService(projectPath: string): ASTService {
  let svc = services.get(projectPath);
  if (!svc) {
    svc = new ASTService(projectPath);
    services.set(projectPath, svc);
  }
  return svc;
}

/**
 * Close all open AST services (call on shutdown).
 */
export function closeAllASTServices(): void {
  for (const svc of services.values()) {
    svc.close();
  }
  services.clear();
}

// ── Route schemas ──

interface IndexBody {
  project_path: string;
  force_reindex?: boolean;
  concurrency?: number;
}

interface FindSymbolQuery {
  project_path: string;
  name: string;
  type?: "function" | "class" | "method";
}

interface FileStructureQuery {
  project_path: string;
  file_path: string;
}

interface CallGraphQuery {
  project_path: string;
  function_name: string;
  limit?: number;
}

interface DependencyQuery {
  project_path: string;
  file_path: string;
}

interface DocstringSearchQuery {
  project_path: string;
  query: string;
  limit?: number;
}

interface StatsQuery {
  project_path: string;
}

// ── Routes ──

export async function astRoutes(app: FastifyInstance): Promise<void> {
  /**
   * POST /api/ast/index — Index a project directory.
   */
  app.post<{ Body: IndexBody }>("/index", async (request, reply) => {
    const { project_path, force_reindex, concurrency } = request.body;

    if (!project_path) {
      return reply.status(400).send({ error: "project_path is required" });
    }

    const svc = getService(project_path);

    try {
      const result: IndexResult = await svc.index({
        forceReindex: force_reindex,
        concurrency,
      });
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return reply.status(500).send({ error: msg });
    }
  });

  /**
   * GET /api/ast/symbols — Find symbols by name.
   */
  app.get<{ Querystring: FindSymbolQuery }>("/symbols", async (request, reply) => {
    const { project_path, name, type } = request.query;

    if (!project_path || !name) {
      return reply.status(400).send({ error: "project_path and name are required" });
    }

    const svc = getService(project_path);
    const matches: SymbolMatch[] = svc.findSymbol(name, { type });
    return { matches, count: matches.length };
  });

  /**
   * GET /api/ast/file — Get the parsed structure of a single file.
   */
  app.get<{ Querystring: FileStructureQuery }>("/file", async (request, reply) => {
    const { project_path, file_path } = request.query;

    if (!project_path || !file_path) {
      return reply.status(400).send({ error: "project_path and file_path are required" });
    }

    const svc = getService(project_path);
    const structure: FileStructure | null = svc.getFileStructure(file_path);

    if (!structure) {
      return reply.status(404).send({ error: "File not found in index" });
    }
    return structure;
  });

  /**
   * GET /api/ast/callers — Get all callers of a function.
   */
  app.get<{ Querystring: CallGraphQuery }>("/callers", async (request, reply) => {
    const { project_path, function_name, limit } = request.query;

    if (!project_path || !function_name) {
      return reply.status(400).send({ error: "project_path and function_name are required" });
    }

    const svc = getService(project_path);
    const callers: CallerRecord[] = svc.getCallers(function_name, limit);
    return { callers, count: callers.length };
  });

  /**
   * GET /api/ast/callees — Get all functions called by a function.
   */
  app.get<{ Querystring: CallGraphQuery }>("/callees", async (request, reply) => {
    const { project_path, function_name, limit } = request.query;

    if (!project_path || !function_name) {
      return reply.status(400).send({ error: "project_path and function_name are required" });
    }

    const svc = getService(project_path);
    const callees: CallerRecord[] = svc.getCallees(function_name, limit);
    return { callees, count: callees.length };
  });

  /**
   * GET /api/ast/dependencies — Get import/dependency info for a file.
   */
  app.get<{ Querystring: DependencyQuery }>("/dependencies", async (request, reply) => {
    const { project_path, file_path } = request.query;

    if (!project_path || !file_path) {
      return reply.status(400).send({ error: "project_path and file_path are required" });
    }

    const svc = getService(project_path);
    const deps: DependencyInfo | null = svc.getDependencies(file_path);

    if (!deps) {
      return reply.status(404).send({ error: "File not found in index" });
    }
    return deps;
  });

  /**
   * GET /api/ast/search — Full-text search over docstrings.
   */
  app.get<{ Querystring: DocstringSearchQuery }>("/search", async (request, reply) => {
    const { project_path, query, limit } = request.query;

    if (!project_path || !query) {
      return reply.status(400).send({ error: "project_path and query are required" });
    }

    const svc = getService(project_path);
    const results: DocstringRecord[] = svc.searchDocstrings(query, limit);
    return { results, count: results.length };
  });

  /**
   * GET /api/ast/stats — Get index statistics.
   */
  app.get<{ Querystring: StatsQuery }>("/stats", async (request, reply) => {
    const { project_path } = request.query;

    if (!project_path) {
      return reply.status(400).send({ error: "project_path is required" });
    }

    const svc = getService(project_path);
    return svc.getStats();
  });

  /**
   * POST /api/ast/reindex-file — Re-index a single file (incremental).
   */
  app.post<{ Body: { project_path: string; file_path: string } }>(
    "/reindex-file",
    async (request, reply) => {
      const { project_path, file_path } = request.body;

      if (!project_path || !file_path) {
        return reply.status(400).send({ error: "project_path and file_path are required" });
      }

      const svc = getService(project_path);
      try {
        const parsed = await svc.indexFile(file_path);
        if (!parsed) {
          return reply.status(400).send({ error: "Unsupported file type" });
        }
        return {
          filePath: parsed.filePath,
          language: parsed.language,
          functions: parsed.functions.length,
          classes: parsed.classes.length,
          imports: parsed.imports.length,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return reply.status(500).send({ error: msg });
      }
    },
  );
}
