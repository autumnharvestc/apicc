import type { ComputedRef, InjectionKey } from "vue";
import type { CollaborationApi } from "../api/collaboration.js";

export type Access = Awaited<ReturnType<CollaborationApi["access"]>>;
export const projectAccess: InjectionKey<ComputedRef<Access | null>> = Symbol("project access");
export function projectRights(a?: Access | null) {
  const member = !!(a?.accountEnabled && a.member);
  const content = member && !!a?.effectiveRole;
  const workspaceAdmin = member && (a?.workspaceRole === 'OWNER' || a?.workspaceRole === 'ADMIN');
  const projectAdmin = content && (a?.effectiveRole === 'OWNER' || a?.effectiveRole === 'ADMIN');
  const manage = workspaceAdmin || projectAdmin;
  const has = (code:string) => !!a?.capabilities.some(x => x === code);
  const sections = [
    ...(manage ? ['policy'] : []),
    ...(content ? ['sharing'] : []),
    ...(content && (has('mock.manage') || has('mock.logs.read') || has('publication.manage')) ? ['mock'] : []),
    ...(content && has('audit.read') ? ['audit'] : []),
  ];
  return { content, manage, workspaceAdmin, projectAdmin, sections,
    sync: manage || content && (has('sync.manage') || has('sync.check') || has('sync.apply') || has('audit.read')),
    canOpen(name:string, hash:string) {
      switch (name) {
        case 'project-collaboration': return hash ? sections.includes(hash.slice(1)) : !!sections.length;
        case 'project-sync-access': return this.sync;
        case 'project-sync-policy': return content && has('sync.manage');
        case 'project-schedule-policy':
        case 'project-automation':
        case 'project-schedule-grants': return projectAdmin;
        case 'project-operations': return manage && content;
        case 'project-ai-policy': return manage;
        default: return false;
      }
    }
  };
}
