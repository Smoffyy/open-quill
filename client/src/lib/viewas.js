import { api } from './api.js';

const ADMIN_SCREENS = /^\/(admin|playground)(\/|$)/;

export function reloadView() {
  if (ADMIN_SCREENS.test(location.pathname)) location.href = '/';
  else location.reload();
}

export async function switchView(role) {
  await api.put('/api/me/view', { role });
  reloadView();
}