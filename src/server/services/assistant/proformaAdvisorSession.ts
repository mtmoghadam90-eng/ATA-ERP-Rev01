import { isAdvisorDraftId } from "../../../utils/proformaAdvisorScope";
import type { AdvisorAnswer, SuggestedItem } from "./advisor";
import { getDb } from "../../db";
import { checkKeyAccess, type AuthUser } from "../../auth";
import { visibilityClause as projectVisibility } from "../projectService";
import { visibilityClause as quoteVisibility } from "../proformaService";
import type { ReadableAttachment } from "./attachments";

export type AdvisorHistoryTurn = { role: "user" | "assistant"; content: string; items?: SuggestedItem[]; margin?: number; targetKey?: string; attachments?: AdvisorAnswer["attachments"] };
export type AdvisorSessionState = {
  turns: AdvisorHistoryTurn[];
  documents: ReadableAttachment[];
  projectFiles?: { fingerprint: string; documents: ReadableAttachment[] };
};
export const emptyAdvisorSession: AdvisorSessionState = { turns: [], documents: [] };
export const advisorId = (value: unknown): value is string => typeof value === "string" && /^[\w-]{1,36}$/.test(value);

export async function openAdvisorSession(projectId: unknown, quoteId: unknown, draftId: unknown, user: AuthUser) {
  if (!advisorId(projectId) || user.sessionEpoch === undefined) return null;
  if (quoteId !== undefined ? !advisorId(quoteId) || draftId !== undefined : !isAdvisorDraftId(draftId)) return null;
  const quoteKey = (quoteId ?? draftId) as string;
  if (checkKeyAccess(user, "erp_products", "read") || checkKeyAccess(user, "erp_proformas", "write") || checkKeyAccess(user, "erp_projects", "read")) return null;
  const db = getDb();
  const [project, quote] = await Promise.all([
    db.project.findFirst({ where: { id: projectId, ...projectVisibility(user) }, select: { id: true } }),
    quoteId === undefined ? Promise.resolve(true) : db.proforma.findFirst({
      where: { id: quoteId, projectId, ...quoteVisibility(user) }, select: { id: true },
    }),
  ]);
  if (!project || !quote) return null;
  const scope = { userId: user.id, accessEpoch: user.sessionEpoch, projectId, quoteKey };
  const key = { userId_accessEpoch_projectId_quoteKey: scope };
  const snapshot = await db.proformaAdvisorSession.findUnique({ where: key });
  return {
    state: snapshot ? JSON.parse(snapshot.state) as AdvisorSessionState : emptyAdvisorSession,
    async write(state: AdvisorSessionState) {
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
