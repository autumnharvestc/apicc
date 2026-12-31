import { normalizeOnlineBaseUrl as canonical } from "../../shared/online/ownership.js";
export interface OnlineWorkspaceActionTarget {
  baseUrl: string;
  workspaceId: string;
  ownerId?: string;
}

export type OnlineWorkspaceAction = "migrate" | "exit";

export function normalizeOnlineBaseUrl(baseUrl: string | null | undefined): string | undefined {
  if (!baseUrl) return;
  try { return canonical(baseUrl); } catch { return; }
}
