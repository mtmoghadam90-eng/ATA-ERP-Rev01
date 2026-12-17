import { getDb } from "../../db";
import { checkKeyAccess, type AuthUser } from "../../auth";
import { visibilityClause as projectVisibility } from "../projectService";
import { visibilityClause as quoteVisibility } from "../proformaService";
import type { ReadableAttachment } from "./attachments";

export type AdvisorHistoryTurn = { role: "user" | "assistant"; content: string };
type State = { turns: AdvisorHistoryTurn[]; documents: ReadableAttachment[] };
export const emptyAdvisorSession: State = { turns: [], documents: [] };
export const advisorId = (value: unknown): value is string => typeof value === "string" && /^[\w-]{1,36}$/.test(value);

export async function openAdvisorSession(projectId: unknown, quoteId: unknown, user: AuthUser) {
  if (!advisorId(projectId) || (quoteId !== undefined && (!advisorId(quoteId) || quoteId === "draft"))) return null;
  if (checkKeyAccess(user, "erp_products", "read") || checkKeyAccess(user, "erp_proformas", "write") || checkKeyAccess(user, "erp_projects", "read")) return null;
  const db = getDb();
  const [project, quote] = await Promise.all([
    db.project.findFirst({ where: { id: projectId, ...projectVisibility(user) }, select: { id: true } }),
    quoteId === undefined ? Promise.resolve(true) : db.proforma.findFirst({
      where: { id: quoteId, projectId, ...quoteVisibility(user) }, select: { id: true },
    }),
  ]);
  if (!project || !quote) return null;
  const scope = { userId: user.id, accessEpoch: user.sessionEpoch, projectId, quoteKey: typeof quoteId === "string" ? quoteId : "draft" };
  const key = { userId_accessEpoch_projectId_quoteKey: scope };
  const snapshot = await db.proformaAdvisorSession.findUnique({ where: key });
  return {
    state: snapshot ? JSON.parse(snapshot.state) as State : emptyAdvisorSession,
    async write(state: State) {
      const payload = { state: JSON.stringify(state) };
      if (!snapshot) {
        try { await db.proformaAdvisorSession.create({ data: { ...scope, ...payload } }); return true; }
        catch (error) {
          if (typeof error === "object" && error && "code" in error && error.code === "P2002") return false;
          throw error;
        }
      }
      const update = await db.proformaAdvisorSession.updateMany({
        where: { ...scope, revision: snapshot.revision },
        data: { ...payload, revision: { increment: 1 } },
      });
      return update.count === 1;
    },
  };
}
