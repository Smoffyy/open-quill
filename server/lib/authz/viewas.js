import { AsyncLocalStorage } from 'node:async_hooks';
import { roleList, PENDING, USER, ADMIN, OWNER } from './roles.js';

const view = new AsyncLocalStorage();

export const storedRole = (user) => (user && typeof user.role === 'string' && user.role ? user.role : PENDING);

export function rolesToView(user) {
  const role = storedRole(user);
  if (role === ADMIN) return [USER];
  if (role !== OWNER) return [];
  return roleList().map(r => r.id).filter(id => id !== OWNER && id !== PENDING);
}

function viewOf(user, session) {
  const role = session?.view_as;
  return role && rolesToView(user).includes(role) ? role : null;
}

export function shownRole(user) {
  const shown = view.getStore();
  return shown && shown.userId === user?.id ? shown.role : null;
}

export function withView(user, session, run) {
  const role = viewOf(user, session);
  return role ? view.run({ userId: user.id, role }, run) : run();
}