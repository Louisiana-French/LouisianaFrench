import { logCode } from '../reporting/reporting';

// For a promise nobody awaits: `load().catch(warn('The list could not load', 'list_load_failed'))`.
// Resolves to undefined. The message and the error stay on the device, in the console. Only the
// code goes into app health reports, and only when the learner said yes.
export const warn = (message, code) => (error) => {
  console.warn(message, error);
  if (code) logCode(code);
};
