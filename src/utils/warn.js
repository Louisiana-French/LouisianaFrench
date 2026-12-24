// For a promise nobody awaits: `load().catch(warn('The list could not load'))`. Resolves to undefined.
export const warn = (message) => (error) => console.warn(message, error);
