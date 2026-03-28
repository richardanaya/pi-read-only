/**
 * Read-Only Mode Extension
 *
 * Provides commands to toggle between read-only and read-write modes.
 * In read-only mode, file-modifying tools are disabled and bash is restricted
 * to an allowlist of safe, read-only commands.
 *
 * Commands:
 * - /read-only  - Disable edit/write tools and restrict bash
 * - /read-write - Restore all tools and full bash access
 *
 * State persists across session reloads and branch navigation.
 */

import type { ExtensionAPI, ExtensionContext } from "@mariozechner/pi-coding-agent";

// State persisted to session
interface ReadOnlyState {
  readOnly: boolean;
}

// Destructive commands blocked in read-only mode
const DESTRUCTIVE_PATTERNS = [
  /\brm\b/i,
  /\brmdir\b/i,
  /\bmv\b/i,
  /\bcp\b/i,
  /\bmkdir\b/i,
  /\btouch\b/i,
  /\bchmod\b/i,
  /\bchown\b/i,
  /\bchgrp\b/i,
  /\bln\b/i,
  /\btee\b/i,
  /\btruncate\b/i,
  /\bdd\b/i,
  /\bshred\b/i,
  /(^|[^<])>(?!>)/, // Single > for redirection (but not >>)
  />>/,             // Append redirection
  /\bnpm\s+(install|uninstall|update|ci|link|publish)/i,
  /\byarn\s+(add|remove|install|publish)/i,
  /\bpnpm\s+(add|remove|install|publish)/i,
  /\bpip\s+(install|uninstall)/i,
  /\bapt(-get)?\s+(install|remove|purge|update|upgrade)/i,
  /\bbrew\s+(install|uninstall|upgrade)/i,
  /\bgit\s+(add|commit|push|pull|merge|rebase|reset|checkout|branch\s+-[dD]|stash|cherry-pick|revert|tag|init|clone)/i,
  /\bsudo\b/i,
  /\bsu\b/i,
  /\bkill\b/i,
  /\bpkill\b/i,
  /\bkillall\b/i,
  /\breboot\b/i,
  /\bshutdown\b/i,
  /\bsystemctl\s+(start|stop|restart|enable|disable)/i,
  /\bservice\s+\S+\s+(start|stop|restart)/i,
  /\b(vim?|nano|emacs|code|subl)\b/i,
];

// Safe read-only commands allowed in read-only mode
const SAFE_PATTERNS = [
  /^\s*cat\b/,
  /^\s*head\b/,
  /^\s*tail\b/,
  /^\s*less\b/,
  /^\s*more\b/,
  /^\s*grep\b/,
  /^\s*find\b/,
  /^\s*ls\b/,
  /^\s*pwd\b/,
  /^\s*echo\b/,
  /^\s*printf\b/,
  /^\s*wc\b/,
  /^\s*sort\b/,
  /^\s*uniq\b/,
  /^\s*diff\b/,
  /^\s*file\b/,
  /^\s*stat\b/,
  /^\s*du\b/,
  /^\s*df\b/,
  /^\s*tree\b/,
  /^\s*which\b/,
  /^\s*whereis\b/,
  /^\s*type\b/,
  /^\s*env\b/,
  /^\s*printenv\b/,
  /^\s*uname\b/,
  /^\s*whoami\b/,
  /^\s*id\b/,
  /^\s*date\b/,
  /^\s*cal\b/,
  /^\s*uptime\b/,
  /^\s*ps\b/,
  /^\s*top\b/,
  /^\s*htop\b/,
  /^\s*free\b/,
  /^\s*git\s+(status|log|diff|show|branch|remote|config\s+--get)/i,
  /^\s*git\s+ls-/i,
  /^\s*npm\s+(list|ls|view|info|search|outdated|audit)/i,
  /^\s*yarn\s+(list|info|why|audit)/i,
  /^\s*node\s+--version/i,
  /^\s*python\s+--version/i,
  /^\s*curl\s/i,
  /^\s*wget\s+-O\s*-/i,
  /^\s*jq\b/,
  /^\s*sed\s+-n/i,
  /^\s*awk\b/,
  /^\s*rg\b/,
  /^\s*fd\b/,
  /^\s*bat\b/,
  /^\s*exa\b/,
];

// Tools that modify files
const RESTRICTED_TOOLS = ["edit", "write"];

export function isSafeCommand(command: string): boolean {
  const isDestructive = DESTRUCTIVE_PATTERNS.some((p) => p.test(command));
  const isSafe = SAFE_PATTERNS.some((p) => p.test(command));
  return !isDestructive && isSafe;
}

export default function readOnlyExtension(pi: ExtensionAPI): void {
  let readOnlyMode = false;

  // Apply the current tool selection
  function applyTools(): void {
    const allTools = pi.getAllTools();
    const allToolNames = allTools.map((t) => t.name);

    if (readOnlyMode) {
      // Filter out restricted tools
      const allowedTools = allToolNames.filter((name) => !RESTRICTED_TOOLS.includes(name));
      pi.setActiveTools(allowedTools);
    } else {
      // Enable all tools
      pi.setActiveTools(allToolNames);
    }
  }

  // Persist current state to session
  function persistState(): void {
    pi.appendEntry<ReadOnlyState>("read-only-mode", {
      readOnly: readOnlyMode,
    });
  }

  // Restore state from session branch
  function restoreFromBranch(ctx: ExtensionContext): void {
    // Get entries in current branch only
    const branchEntries = ctx.sessionManager.getBranch();

    // Find the most recent read-only-mode entry
    for (let i = branchEntries.length - 1; i >= 0; i--) {
      const entry = branchEntries[i];
      if (entry.type === "custom" && entry.customType === "read-only-mode") {
        const data = entry.data as ReadOnlyState | undefined;
        if (data) {
          readOnlyMode = data.readOnly;
          applyTools();
          return;
        }
      }
    }

    // No saved state - sync with currently active tools
    const currentTools = pi.getActiveTools();
    // Check if we're in read-only mode by seeing if restricted tools are missing
    readOnlyMode = RESTRICTED_TOOLS.some((tool) => !currentTools.includes(tool));
  }

  // Register /read-only command
  pi.registerCommand("read-only", {
    description: "Enable read-only mode (disable edit/write, restrict bash)",
    handler: async (_args, ctx) => {
      if (readOnlyMode) {
        ctx.ui.notify("Already in read-only mode", "info");
        return;
      }

      readOnlyMode = true;
      applyTools();
      persistState();

      const activeTools = pi.getActiveTools();
      ctx.ui.notify(
        `Read-only mode enabled. Active tools: ${activeTools.join(", ")}. Bash restricted to safe commands.`,
        "info"
      );
    },
  });

  // Register /read-write command
  pi.registerCommand("read-write", {
    description: "Disable read-only mode (restore edit/write and full bash)",
    handler: async (_args, ctx) => {
      if (!readOnlyMode) {
        ctx.ui.notify("Already in read-write mode", "info");
        return;
      }

      readOnlyMode = false;
      applyTools();
      persistState();

      const activeTools = pi.getActiveTools();
      ctx.ui.notify(
        `Read-write mode enabled. Active tools: ${activeTools.join(", ")}. Bash unrestricted.`,
        "info"
      );
    },
  });

  // Block edit/write tool calls when in read-only mode (as a safety net)
  pi.on("tool_call", async (event) => {
    if (!readOnlyMode) return;

    if (RESTRICTED_TOOLS.includes(event.toolName)) {
      return {
        block: true,
        reason: `Read-only mode is active. The ${event.toolName} tool is disabled. Use /read-write to restore full access.`,
      };
    }

    // Block dangerous bash commands in read-only mode
    if (event.toolName === "bash") {
      const command = event.input.command as string;
      if (!isSafeCommand(command)) {
        return {
          block: true,
          reason: `Read-only mode: bash command blocked (not allowlisted). Use /read-write to disable read-only mode first.\nCommand: ${command}`,
        };
      }
    }
  });

  // Restore state on session start
  pi.on("session_start", async (_event, ctx) => {
    restoreFromBranch(ctx);
  });

  // Restore state when navigating the session tree
  pi.on("session_tree", async (_event, ctx) => {
    restoreFromBranch(ctx);
  });

  // Restore state after forking
  pi.on("session_fork", async (_event, ctx) => {
    restoreFromBranch(ctx);
  });
}
