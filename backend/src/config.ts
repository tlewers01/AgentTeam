import { config } from "dotenv";
import { resolve } from "path";
import { homedir } from "os";

config({ path: resolve(import.meta.dirname, "..", ".env") });

function envStr(key: string, fallback: string): string {
  return process.env[key]?.trim() || fallback;
}

function envNum(key: string, fallback: number): number {
  const v = process.env[key]?.trim();
  return v ? Number(v) : fallback;
}

export const settings = {
  claudeModel: envStr("CLAUDE_MODEL", "claude-sonnet-4-5-20250929"),
  claudePermissionMode: envStr("CLAUDE_PERMISSION_MODE", "bypassPermissions") as
    | "default"
    | "acceptEdits"
    | "bypassPermissions"
    | "plan",
  claudeMaxBudgetUsd: envNum("CLAUDE_MAX_BUDGET_USD", 5.0),
  claudeMaxTurns: envNum("CLAUDE_MAX_TURNS", 100),
  claudeHome: resolve(homedir(), ".claude"),
  claudeCwd: process.env["CLAUDE_CWD"]?.trim() || undefined,
  maxAgentsPerTeam: envNum("MAX_AGENTS_PER_TEAM", 4),
  corsOrigins: envStr("CORS_ORIGINS", "http://localhost:5173").split(","),
  port: envNum("PORT", 8000),
} as const;

export type Settings = typeof settings;
