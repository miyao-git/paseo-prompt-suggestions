/**
 * Paseo marks an agent that another agent dispatched with these labels; the hook's own
 * `parentAgentId` stays null for them. Same names as `@getpaseo/protocol/agent-labels`, repeated
 * here so the plugin needs no runtime import of the protocol package.
 */
const DISPATCH_LABEL = "dispatch";
const WORKER_VALUE = "worker";
const PARENT_AGENT_LABEL = "paseo.parent-agent-id";

/**
 * True for a worker another agent dispatched, whose turns nobody answers. Labels that could not
 * be read count as not dispatched: a suggestion is then still made, as before.
 */
export function isDispatchedWorker(labels: Record<string, string> | null | undefined): boolean {
  if (!labels) return false;
  if (labels[DISPATCH_LABEL] === WORKER_VALUE) return true;
  const parent = labels[PARENT_AGENT_LABEL];
  return typeof parent === "string" && parent.trim().length > 0;
}
