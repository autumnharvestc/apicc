const key = 'apicc.member.return';
const path = /^\/workspaces\/[1-9][0-9]{0,18}\/projects\/[1-9][0-9]{0,18}\/(?:publications\/[1-9][0-9]{0,18}(?:\/links\/[1-9][0-9]{0,18})?|links\/[1-9][0-9]{0,18})$/;

export function rememberMemberTarget(value: unknown) {
  sessionStorage.removeItem(key);
  if (typeof value === 'string' && path.test(value)) sessionStorage.setItem(key, value);
}

export function consumeMemberTarget() {
  const saved = sessionStorage.getItem(key);
  sessionStorage.removeItem(key);
  return saved && path.test(saved) ? saved : null;
}
