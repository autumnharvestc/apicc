import type { Router } from 'vue-router';

const key = 'apicc.member.return';
const governance = /^\/workspaces\/[1-9][0-9]{0,18}(?:\/projects\/[1-9][0-9]{0,18})?\/(?:ai-policy|sync-policy|schedule-policy|collaboration|operations)\?from=desktop$/;
const path = /^\/workspaces\/[1-9][0-9]{0,18}\/projects\/[1-9][0-9]{0,18}\/(?:publications\/[1-9][0-9]{0,18}(?:\/links\/[1-9][0-9]{0,18})?|links\/[1-9][0-9]{0,18})$/;

export function loginTarget(router: Router, value: unknown): string {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') ||
    /[\\\u0000-\u001f\u007f]/.test(value)) return '/';
  try {
    const target = router.resolve(value);
    if (!target.matched.length || !target.meta.requiresAuth || target.path !== value.split(/[?#]/,1)[0]) return '/';
    if (['member-publication','member-link','link-pickup'].includes(String(target.name))) return path.test(value) ? value : '/';
    return target.fullPath;
  } catch { return '/'; }
}

export function rememberMemberTarget(value: unknown) {
  sessionStorage.removeItem(key);
  if (typeof value === 'string' && (path.test(value) || governance.test(value))) sessionStorage.setItem(key, value);
}

export function consumeMemberTarget() {
  const saved = sessionStorage.getItem(key);
  sessionStorage.removeItem(key);
  return saved && (path.test(saved) || governance.test(saved)) ? saved : null;
}
