// Kept in plain JavaScript: the analytics snippet predates the TypeScript migration
export function trackClick(name) {
    return fetch('/api/events', { method: 'POST', body: JSON.stringify({ name, at: Date.now() }) });
}
