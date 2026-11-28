/**
 * Claude Code's own slash commands and their aliases, as the installed CLI
 * has them (2.1.326), for telling one from a typo of a bot command.
 *
 * The probe in available-commands.ts reads the list a headless `claude -p`
 * reports, which holds only what works headless: interactive-only commands
 * (`/export`, `/hooks`, `/theme`, `/cd`…) and every alias (`/rc`, `/peers`)
 * are missing from it, and the typo fallback took them for a misspelt bot
 * command (`/export` → "did you mean /effort"). This list fills that gap. A
 * name it lacks still reaches Claude Code, through the fallback's "as typed"
 * button, so a stale list costs a tap, not the command.
 *
 * Refresh it from the binary (`readlink -f "$(command -v claude)"`): the name
 * and aliases of every command object in it, `{type:"local"|"local-jsx"|
 * "prompt", name:"…", description:"…"}`, in either key order.
 */
export const CLAUDE_CODE_COMMAND_NAMES: ReadonlySet<string> = new Set([
  'add-dir', 'advisor', 'agents', 'allowed-tools', 'android', 'app',
  'artifacts', 'auto-mode-setup', 'autocompact', 'autofix-pr', 'background',
  'bashes', 'bg', 'branch', 'break-reminder', 'breaks', 'brief', 'btw', 'bug',
  'cd', 'checkpoint', 'clear', 'cloud-plugins', 'color', 'compact', 'config',
  'context', 'continue', 'copy', 'cost', 'daemon', 'design-consent',
  'design-login', 'design-revoke', 'desktop', 'doctor', 'downtime', 'effort',
  'exit', 'export', 'extra-usage', 'feedback', 'focus', 'fork', 'goal',
  'heapdump', 'help', 'hooks', 'ide', 'import', 'insights', 'install',
  'install-github-app', 'install-slack-app', 'ios', 'keybindings',
  'list-agents', 'login', 'logout', 'loop', 'loops', 'marketplace', 'mcp',
  'memory', 'mobile', 'model', 'name', 'new', 'output-style', 'peers',
  'permissions', 'plan', 'plugin', 'plugins', 'powerup', 'privacy-settings',
  'pro-trial-expired', 'proactive', 'project', 'quit', 'radio',
  'rate-limit-options', 'rc', 'recap', 'release-notes', 'reload-plugins',
  'reload-skills', 'remote', 'remote-control', 'remote-env', 'rename', 'reset',
  'resume', 'review', 'rewind', 'scroll-speed', 'session', 'settings',
  'setup-bedrock', 'setup-vertex', 'share', 'skill-doctor', 'skills', 'stats',
  'status', 'statusline', 'stickers', 'stop', 'subtask', 'tasks',
  'team-onboarding', 'teleport', 'terminal-setup', 'theme', 'tp', 'tui',
  'undo', 'upgrade', 'usage', 'usage-credits', 'use-case', 'version', 'voice',
  'web-setup', 'wellbeing', 'workflow-launch-exec', 'workflows',
]);
