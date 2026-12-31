import { loginBoardCli } from "../../client/board-auth.js";
import { resolveCommandContext, type BaseClientOptions } from "./common.js";

export async function resolveAgentUpdateContext(options: BaseClientOptions & { boardLogin?: boolean }) {
  // An UpdateAgent payload can contain provider credentials. Keep it out of the approval page.
  const command = "paperclipai agent update";
  const ctx = resolveCommandContext(options, {
    interactiveAuthCommand: options.boardLogin ? false : command,
  });
  if (!options.boardLogin) return ctx;

  if (
    (ctx.authSource !== "none" && ctx.authSource !== "stored_board") ||
    ctx.profile.persona === "agent" || ctx.profile.agentId || ctx.api.runId || process.env.PAPERCLIP_AGENT_ID?.trim()
  ) {
    throw new Error("--board-login requires a user context without agent identity, run ID or explicit API key.");
  }
  if (ctx.authSource === "stored_board") return ctx;

  // Authenticated servers may conceal inaccessible agents with 404. Get approval
  // before sending the payload, even if stdin/stdout are redirected.
  const login = await loginBoardCli({
    apiBase: ctx.api.apiBase,
    requestedAccess: "board",
    requestedCompanyId: ctx.companyId ?? null,
    command,
    openBrowser: false,
  });
  ctx.api.setApiKey(login.token);
  return ctx;
}
