// Bounded scan covers the single-line pointer plus an optional sandbox hint and pasted_content wrappers.
const BRIEF_POINTER_SCAN_LIMIT = 1024
const POINTER_LEAD =
  'You are a worker started by Orca, the multi-agent IDE you are running in. Get your task from Orca by running '
const POINTER_BODY_RE =
  /^`?(orca(?:-dev|-ide)?)\s+orchestration\s+brief\s+--dispatch\s+(ctx_[A-Za-z0-9_-]+)`?(?:,\s+then follow it\.?)?(?:\s+([^\r\n]+))?$/

export const ANTIGRAVITY_ORCHESTRATION_BYPASS_COMMANDS = [
  'check',
  'ask',
  'send',
  'task-update',
  'reply'
] as const

/** Codex's Windows sandbox account cannot read Orca's install, so its shell cannot find or run the CLI (#49301).
 *  `laterCommand` names the command the agent most needs to keep working, such as worker_done. */
export function windowsSandboxCliEscalationRule(cli: string, laterCommand: string): string {
  return `On Windows, if a sandboxed shell reports \`${cli}\` as not recognized or access denied before Orca itself runs, the sandbox cannot read Orca's install: re-run that command, and later \`${cli}\` commands including ${laterCommand}, with escalated permissions.`
}

/** Antigravity's terminal sandbox blocks Orca runtime metadata/socket access (#55341); keep the bypass list closed. */
export function antigravityOrchestrationSandboxBypassRule(
  cli: string,
  commands: readonly string[] = ANTIGRAVITY_ORCHESTRATION_BYPASS_COMMANDS
): string {
  return `Run only these \`${cli} orchestration\` commands (${commands.map((c) => `\`${c}\``).join(', ')}) with the terminal sandbox bypassed (\`BypassSandbox: true\`); Antigravity's sandbox blocks Orca runtime access.`
}

/** Single-line Windows terminal worker pointer; backticks stay intact under PowerShell single quotes and cmd double quotes. */
export function buildWindowsDispatchBriefPointer(
  dispatchId: string,
  cli: 'orca' | 'orca-dev' | 'orca-ide' = 'orca'
): string {
  return `${POINTER_LEAD}\`${cli} orchestration brief --dispatch ${dispatchId}\`, then follow it.`
}

/** Extract the Dispatch ID from a brief-pointer prompt, or null for other prompts. */
export function getOrcaDispatchBriefPointerDispatchId(prompt: string): string | null {
  const stripped = prompt
    .slice(0, BRIEF_POINTER_SCAN_LIMIT)
    .trim()
    .replace(/^(?:<pasted_content[^>]{0,64}>\s*)+|(?:\s*<\/pasted_content>)+$/g, '')
  if (!stripped.startsWith(POINTER_LEAD)) {
    return null
  }
  const match = POINTER_BODY_RE.exec(stripped.slice(POINTER_LEAD.length))
  if (!match) {
    return null
  }
  const [, cli, dispatchId, trailing] = match
  if (!trailing) {
    return dispatchId
  }
  const hints = [
    windowsSandboxCliEscalationRule(cli, 'worker_done'),
    antigravityOrchestrationSandboxBypassRule(cli, [
      'brief',
      ...ANTIGRAVITY_ORCHESTRATION_BYPASS_COMMANDS
    ])
  ]
  return hints.some((hint) => trailing === hint || trailing === hint.replaceAll('`', ''))
    ? dispatchId
    : null
}
