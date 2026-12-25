export function unsavedError(error, messages) {
  if (!error) return null;
  const saved = messages.some(m => m.failure && m.failure.message === error.message && m.failure.reference === (error.reference || ''));
  return saved ? null : error;
}

export const withoutFailure = (messages, id) => messages.map(m => (m.id === id && m.failure ? { ...m, failure: null } : m));