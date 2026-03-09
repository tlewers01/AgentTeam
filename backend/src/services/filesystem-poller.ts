import { resolve, basename } from "path";
import { homedir } from "os";
import { readFile, stat, readdir } from "fs/promises";
import type { Settings } from "../config.js";
import type {
  WarRoomState,
  WarRoomTask,
  AgentMessage,
  TeamMember,
} from "../types.js";

const POLL_INTERVAL_MS = 1500;
const log = (...args: unknown[]) => console.log("[fs-poller]", ...args);

/**
 * Polls ~/.claude/teams/{name}/ and ~/.claude/tasks/{name}/ for
 * authoritative team state. Uses mtime for cheap change detection.
 */
export class FilesystemPoller {
  private timer: ReturnType<typeof setInterval> | null = null;
  private mtimeCache = new Map<string, number>();
  private state: WarRoomState;
  private readonly teamsDir: string;
  private readonly tasksDir: string;

  constructor(settings: Settings, teamName: string) {
    const claudeHome = settings.claudeHome || resolve(homedir(), ".claude");
    this.teamsDir = resolve(claudeHome, "teams", teamName);
    this.tasksDir = resolve(claudeHome, "tasks", teamName);
    log(`init teamsDir=${this.teamsDir} tasksDir=${this.tasksDir}`);

    this.state = {
      tasks: [],
      messages: [],
      members: [],
      leadAgentId: "",
      teamName,
      lastUpdated: new Date().toISOString(),
    };
  }

  get isRunning(): boolean {
    return this.timer !== null;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.pollOnce().catch((err) => {
        console.error("[FilesystemPoller] poll error:", err);
      });
    }, POLL_INTERVAL_MS);
    // Kick off first poll immediately
    this.pollOnce().catch(() => {});
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  getCurrentState(): WarRoomState {
    return { ...this.state };
  }

  private async pollOnce(): Promise<void> {
    await Promise.all([
      this.pollConfig(),
      this.pollTasks(),
      this.pollInboxes(),
    ]);
    this.state.lastUpdated = new Date().toISOString();
  }

  /**
   * Read config.json for team members and lead agent ID.
   */
  private async pollConfig(): Promise<void> {
    const configPath = resolve(this.teamsDir, "config.json");
    if (!(await this.hasChanged(configPath))) return;

    try {
      const raw = await readFile(configPath, "utf-8");
      const config = JSON.parse(raw) as Record<string, unknown>;

      if (config.lead_agent_id) {
        this.state.leadAgentId = config.lead_agent_id as string;
      }

      if (Array.isArray(config.members)) {
        const prevCount = this.state.members.length;
        this.state.members = (config.members as Record<string, unknown>[]).map(
          (m) => ({
            name: (m.name as string) || "unknown",
            role: (m.agent_type as string) || (m.role as string) || "agent",
            status: (m.status as TeamMember["status"]) || "active",
            currentTask: m.current_task as string | undefined,
            color: m.color as string | undefined,
          }),
        );
        if (this.state.members.length !== prevCount) {
          log(`config: ${this.state.members.length} members: [${this.state.members.map(m => m.name).join(", ")}]`);
        }
      }
    } catch {
      // File may not exist yet — that's fine
    }
  }

  /**
   * Read tasks/*.json for the task board.
   */
  private async pollTasks(): Promise<void> {
    try {
      const files = await readdir(this.tasksDir);
      const jsonFiles = files.filter((f) => f.endsWith(".json"));

      const tasks: WarRoomTask[] = [];
      for (const file of jsonFiles) {
        const filePath = resolve(this.tasksDir, file);
        if (!(await this.hasChanged(filePath))) {
          // Use cached task if exists
          const cached = this.state.tasks.find(
            (t) => t.id === basename(file, ".json"),
          );
          if (cached) tasks.push(cached);
          continue;
        }

        try {
          const raw = await readFile(filePath, "utf-8");
          const data = JSON.parse(raw) as Record<string, unknown>;
          const meta = data.metadata as Record<string, unknown> | undefined;
          const description = (data.description as string) || "";

          // For internal SDK tasks (teammate tracking), use description as subject if subject is just a name
          let subject = (data.subject as string) || (data.title as string) || "";
          if (meta?._internal && description) {
            // Truncate long descriptions for display
            subject = description.length > 80 ? description.slice(0, 80) + "..." : description;
          }

          tasks.push({
            id: (data.id as string) || basename(file, ".json"),
            subject,
            status:
              (data.status as WarRoomTask["status"]) || "pending",
            owner: (data.assignee as string) || (data.owner as string) || undefined,
            blockedBy: Array.isArray(data.blockedBy) ? data.blockedBy as string[] :
              Array.isArray(data.blocked_by) ? data.blocked_by as string[] : undefined,
          });
        } catch {
          // Skip unparseable files
        }
      }

      if (tasks.length !== this.state.tasks.length) {
        log(`tasks: ${tasks.length} tasks [${tasks.map(t => `#${t.id}:${t.status}`).join(", ")}]`);
      }
      this.state.tasks = tasks;
    } catch {
      // Directory may not exist yet
    }
  }

  /**
   * Read inboxes/*.json for inter-agent messages.
   */
  private async pollInboxes(): Promise<void> {
    const inboxesDir = resolve(this.teamsDir, "inboxes");

    try {
      const files = await readdir(inboxesDir);
      const jsonFiles = files.filter((f) => f.endsWith(".json"));

      const messages: AgentMessage[] = [];
      for (const file of jsonFiles) {
        const filePath = resolve(inboxesDir, file);
        if (!(await this.hasChanged(filePath))) {
          // Use cached messages for this inbox
          const inbox = basename(file, ".json");
          const cached = this.state.messages.filter((m) => m.to === inbox);
          messages.push(...cached);
          continue;
        }

        try {
          const raw = await readFile(filePath, "utf-8");
          const data = JSON.parse(raw);
          const inbox = basename(file, ".json");

          // Inbox can be an array of messages or a single message object
          const items = Array.isArray(data) ? data : [data];
          for (const item of items) {
            const m = item as Record<string, unknown>;
            messages.push({
              id: (m.id as string) || `${inbox}-${messages.length}`,
              from: (m.sender as string) || (m.from as string) || "unknown",
              to: (m.inbox as string) || inbox,
              summary: (m.summary as string) || "",
              content: (m.content as string) || (m.text as string) || "",
              timestamp:
                (m.timestamp as string) || new Date().toISOString(),
            });
          }
        } catch {
          // Skip unparseable files
        }
      }

      if (messages.length !== this.state.messages.length) {
        log(`inboxes: ${messages.length} messages [${messages.map(m => `${m.from}→${m.to}`).join(", ")}]`);
      }
      this.state.messages = messages;
    } catch {
      // Directory may not exist yet
    }
  }

  /**
   * Check if a file's mtime has changed since last poll.
   */
  private async hasChanged(filePath: string): Promise<boolean> {
    try {
      const s = await stat(filePath);
      const mtime = s.mtimeMs;
      const cached = this.mtimeCache.get(filePath);

      if (cached !== undefined && cached === mtime) {
        return false;
      }

      this.mtimeCache.set(filePath, mtime);
      return true;
    } catch {
      return false;
    }
  }
}
