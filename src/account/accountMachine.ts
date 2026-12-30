import type { SetUsernameResult } from '../identity/username';
import type { LinkEmail } from './authLink';
import { isValidUsernameFormat } from './usernameFormat';

export type OAuthProvider = 'google' | 'apple';
export type Provider = 'email' | OAuthProvider;
export type Identity = { id: string; email: string; username: string | null; provider: Provider };
export type FieldName = 'username' | 'email' | 'password';
export type AuthFailure =
  | 'wrongCredentials' | 'emailTaken' | 'emailNotConfirmed' | 'weakPassword' | 'rateLimited'
  | 'network' | 'unavailable' | 'unknown' | 'oauthCancelled' | 'oauthFailed';
export type SubmitFailure = Exclude<AuthFailure, 'oauthCancelled'>
  | 'invalidUsername' | 'emailMissing' | 'passwordMissing' | 'linkExpired' | 'linkOffline';
export type Submit =
  | { status: 'editing' }
  | { status: 'submitting' }
  | { status: 'oauth'; provider: OAuthProvider }
  | { status: 'failed'; failure: SubmitFailure; provider?: OAuthProvider };
export type Deletion =
  | { phase: 'confirm'; typed: string; failure?: 'network' | 'unknown' | 'appleReauthRequired' }
  | { phase: 'deleting' };
export type UsernameReply = 'available' | 'current' | 'taken' | 'invalid' | 'reserved' | 'error';
export type UsernameAvailability =
  | { status: 'unchecked' }
  | { status: 'checking'; value: string }
  | { status: 'settled'; value: string; reply: UsernameReply };
export type UsernameSubmit =
  | { status: 'editing' }
  | { status: 'submitting' }
  | { status: 'failed'; failure: 'taken' | 'reserved' | 'invalid' | 'network' }
  | { status: 'failed'; failure: 'too_soon'; retryAt: string };
export type AccountView =
  | { kind: 'signIn'; email: string; password: string; submit: Submit; notice?: 'passwordSaved' }
  | { kind: 'create'; username: string; email: string; password: string; submit: Submit }
  | { kind: 'forgot'; email: string; submit: Submit; confirm?: true }
  | { kind: 'inbox'; reason: 'passwordReset' | 'confirmSignUp'; email: string }
  | { kind: 'setNewPassword'; password: string; submit: Submit; sessionEnded?: true; exit?: 'offered' | 'signingOut' }
  | { kind: 'passwordSaved'; identity: Identity }
  | { kind: 'username'; identity: Identity; draft: string; availability: UsernameAvailability; submit: UsernameSubmit; mode: 'first' | 'change' }
  | { kind: 'usernameSaved'; identity: Identity & { username: string } }
  | { kind: 'signedIn'; identity: Identity; signingOut: boolean }
  | { kind: 'deleteAccount'; identity: Identity; deletion: Deletion }
  | { kind: 'accountDeleted'; appleStaysLinked?: true };
// The name typed at Create account that could not be saved, and why.
type UnsavedUsername = { usernameFailed?: Extract<SetUsernameResult, { ok: false }>; requestedUsername?: string };
export type AuthResult =
  | ({ ok: true; identity: Identity; profileRead?: boolean } & UnsavedUsername)
  | { ok: true; pending: 'confirmSignUp' | 'passwordReset' }
  | { ok: false; failure: AuthFailure };
export type DeleteResult =
  | { ok: true; appleRevoked?: boolean }
  | { ok: false; failure: 'network' | 'notSignedIn' | 'unknown' | 'appleReauthRequired' | 'cancelled'; identity?: never }
  // Another learner signed in meanwhile. Nothing of theirs was deleted.
  | { ok: false; failure: 'replaced'; identity: Identity | null };
export type AccountEvent =
  | ({ type: 'opened'; identity: Identity | null; profileRead?: boolean; passwordSaved?: never } & UnsavedUsername)
  | { type: 'opened'; identity: null; profileRead?: never; passwordSaved: true }
  | { type: 'recoveryLinkOpened' }
  | { type: 'linkFailed'; failure: SubmitFailure; resend?: LinkEmail }
  | { type: 'navigated'; to: 'signIn' | 'create' | 'forgot' }
  | { type: 'edited'; field: FieldName | 'typed'; value: string }
  | { type: 'submitted' }
  | { type: 'providerChosen'; provider: OAuthProvider }
  | { type: 'authSettled'; result: AuthResult }
  | { type: 'usernameEdited'; value: string }
  | { type: 'usernameChecked'; value: string; result: { status: UsernameReply } }
  | { type: 'usernameEntryChosen' }
  | { type: 'usernameSaved' }
  | { type: 'usernameSkipped' }
  | { type: 'usernameSettled'; result: SetUsernameResult }
  | { type: 'signOutRequested' } | { type: 'signedOut' }
  | { type: 'deleteRequested' } | { type: 'deleteCancelled' }
  | { type: 'deleteConfirmed' }
  | { type: 'deleteSettled'; result: DeleteResult };
export type Effect =
  | { run: 'signIn'; email: string; password: string }
  | { run: 'signUp'; email: string; password: string; username: string | null }
  | { run: 'signInWithProvider'; provider: OAuthProvider }
  | { run: 'sendReset'; email: string }
  | { run: 'sendConfirm'; email: string }
  | { run: 'updatePassword'; password: string }
  | { run: 'signOut' }
  | { run: 'deleteAccount'; id: string }
  | { run: 'checkUsername'; value: string }
  | { run: 'setUsername'; name: string };

export const DELETE_WORD = 'DELETE';
const PASSWORD_MIN = 8;
const EDITING: Submit = { status: 'editing' };
type FormView = Extract<AccountView, { kind: 'signIn' | 'create' | 'forgot' | 'setNewPassword' }>;
type SignedInView = Extract<AccountView, { kind: 'signedIn' }>;
type DeleteView = Extract<AccountView, { kind: 'deleteAccount' }>;
type UsernameView = Extract<AccountView, { kind: 'username' }>;

// The first sign-in method of an account, as Supabase names it.
export function asProvider(value: unknown): Provider {
  return value === 'google' || value === 'apple' ? value : 'email';
}

export function initialView(identity: Identity | null): AccountView {
  if (identity) return { kind: 'signedIn', identity, signingOut: false };
  return { kind: 'signIn', email: '', password: '', submit: EDITING };
}

// The password changed but the learner never saw it succeed, so Sign in says so.
function savedSignIn(): AccountView {
  return { kind: 'signIn', email: '', password: '', submit: EDITING, notice: 'passwordSaved' };
}

export function isDeleteArmed(deletion: Deletion): boolean {
  return deletion.phase === 'confirm' && deletion.typed === DELETE_WORD;
}

export function canDismiss(view: AccountView): boolean {
  switch (view.kind) {
    case 'signedIn': return !view.signingOut;
    case 'deleteAccount': return view.deletion.phase === 'confirm';
    case 'signIn':
    case 'create':
    case 'forgot': return !formBusy(view.submit);
    case 'username': return view.submit.status !== 'submitting';
    case 'inbox':
    case 'usernameSaved': return true;
    case 'setNewPassword':
    case 'passwordSaved':
    case 'accountDeleted': return false;
    default: { const unreachable: never = view; return unreachable; }
  }
}

// Only a save that failed lets the learner leave without a new password.
export function canLeaveNewPassword(view: AccountView): boolean {
  return view.kind === 'setNewPassword' && view.exit === 'offered' && !formBusy(view.submit);
}

export function reduce(view: AccountView, event: AccountEvent): AccountView {
  // A link can sign in someone else while a delete waits. The window never shows one learner over the session of another.
  const nextLearner = view.kind === 'deleteAccount' && event.type === 'opened' && event.identity && event.identity.id !== view.identity.id;
  if (sessionLocked(view) && !nextLearner && (event.type === 'opened' || event.type === 'recoveryLinkOpened' || event.type === 'linkFailed')) {
    return view;
  }
  if (event.type === 'opened') {
    // The late save landed, so the password changed and the recovery session is gone. Sign in once this save settles.
    if (view.kind === 'setNewPassword' && view.submit.status === 'submitting' && event.identity === null) {
      return { ...view, sessionEnded: true };
    }
    if (formStatus(view) === 'submitting' || formStatus(view) === 'oauth') return view;
    if (view.kind === 'username' && view.submit.status === 'submitting') return view;
    if (event.identity && event.usernameFailed) {
      return settleUsername(openUsername(event.identity, event.requestedUsername), event.usernameFailed);
    }
    if (event.identity?.username === null && event.profileRead === true) return openUsername(event.identity);
    return event.passwordSaved ? savedSignIn() : initialView(event.identity);
  }
  if (event.type === 'recoveryLinkOpened') return { kind: 'setNewPassword', password: '', submit: EDITING };
  if (event.type === 'linkFailed') return applyLinkFailure(view, event.failure, event.resend);
  const deleted = 'identity' in view ? afterDelete(view.identity, event) : null;
  if (deleted) return deleted;
  switch (view.kind) {
    case 'signIn':
    case 'create':
    case 'forgot':
    case 'setNewPassword':
      return reduceForm(view, event);
    case 'username':
      return reduceUsername(view, event);
    case 'inbox':
    case 'passwordSaved':
    case 'usernameSaved':
    case 'accountDeleted':
      return event.type === 'navigated' ? navigate(view, event.to) : view;
    case 'signedIn':
      return reduceSignedIn(view, event);
    case 'deleteAccount':
      return reduceDelete(view, event);
    default: { const unreachable: never = view; return unreachable; }
  }
}

export function effectFor(prev: AccountView, next: AccountView): Effect | null {
  if (entered(prev, next, 'submitting')) {
    if (next.kind === 'signIn') return { run: 'signIn', email: next.email, password: next.password };
    if (next.kind === 'create') {
      return { run: 'signUp', email: next.email, password: next.password, username: next.username === '' ? null : next.username };
    }
    if (next.kind === 'forgot') return { run: next.confirm ? 'sendConfirm' : 'sendReset', email: next.email };
    if (next.kind === 'setNewPassword') return { run: 'updatePassword', password: next.password };
  }
  if (entered(prev, next, 'oauth') && (next.kind === 'signIn' || next.kind === 'create') && next.submit.status === 'oauth') {
    return { run: 'signInWithProvider', provider: next.submit.provider };
  }
  if (signingOut(next) && !signingOut(prev)) {
    return { run: 'signOut' };
  }
  if (next.kind === 'deleteAccount' && next.deletion.phase === 'deleting' && !(prev.kind === 'deleteAccount' && prev.deletion.phase === 'deleting')) {
    return { run: 'deleteAccount', id: next.identity.id };
  }
  const check = checking(next);
  if (check && check !== checking(prev)) return { run: 'checkUsername', value: check };
  if (next.kind === 'username' && next.submit.status === 'submitting' && !(prev.kind === 'username' && prev.submit.status === 'submitting')) {
    return { run: 'setUsername', name: next.draft };
  }
  return null;
}

function reduceForm(view: FormView, event: AccountEvent): AccountView {
  if (view.kind === 'setNewPassword') {
    if (view.exit === 'signingOut') return event.type === 'signedOut' ? initialView(null) : view;
    if (event.type === 'signOutRequested') return canLeaveNewPassword(view) ? { ...view, exit: 'signingOut' } : view;
  }
  if (event.type === 'edited') return editForm(view, event.field, event.value);
  if (event.type === 'submitted') return submitForm(view);
  if (event.type === 'providerChosen') {
    if (view.kind !== 'signIn' && view.kind !== 'create') return view;
    if (formBusy(view.submit)) return view;
    return { ...view, submit: { status: 'oauth', provider: event.provider } };
  }
  if (event.type === 'authSettled') return applyAuth(view, event.result);
  if (event.type === 'navigated') return formBusy(view.submit) ? view : navigate(view, event.to);
  return view;
}

// Also after a time limit: the account can be gone while the window still shows it.
function afterDelete(shown: Identity, event: AccountEvent): AccountView | null {
  if (event.type !== 'deleteSettled') return null;
  if (!event.result.ok) {
    if (event.result.failure !== 'replaced' || event.result.identity?.id === shown.id) return null;
    return initialView(event.result.identity);
  }
  return event.result.appleRevoked === false ? { kind: 'accountDeleted', appleStaysLinked: true } : { kind: 'accountDeleted' };
}

function reduceSignedIn(view: SignedInView, event: AccountEvent): AccountView {
  if (event.type === 'signOutRequested') return view.signingOut ? view : { ...view, signingOut: true };
  if (event.type === 'signedOut') return view.signingOut ? initialView(null) : view;
  if (event.type === 'usernameEntryChosen') {
    if (view.signingOut) return view;
    const { username } = view.identity;
    return { ...openUsername(view.identity, username ?? ''), mode: username === null ? 'first' : 'change' };
  }
  if (event.type === 'deleteRequested') {
    if (view.signingOut) return view;
    return { kind: 'deleteAccount', identity: view.identity, deletion: { phase: 'confirm', typed: '' } };
  }
  return view;
}

function reduceDelete(view: DeleteView, event: AccountEvent): AccountView {
  if (view.deletion.phase === 'deleting') {
    // `replaced` with the learner on screen is the answer to a delete by the one before.
    if (event.type !== 'deleteSettled' || event.result.ok || event.result.failure === 'replaced') return view;
    if (event.result.failure === 'notSignedIn') return initialView(null);
    if (event.result.failure === 'cancelled') return { ...view, deletion: { phase: 'confirm', typed: '' } };
    return {
      kind: 'deleteAccount', identity: view.identity,
      deletion: { phase: 'confirm', typed: '', failure: event.result.failure }
    };
  }
  if (event.type === 'edited') {
    if (event.field !== 'typed') return view;
    return { ...view, deletion: { phase: 'confirm', typed: event.value } };
  }
  if (event.type === 'deleteCancelled') return { kind: 'signedIn', identity: view.identity, signingOut: false };
  if (event.type === 'deleteConfirmed') {
    if (!isDeleteArmed(view.deletion)) return view;
    return { ...view, deletion: { phase: 'deleting' } };
  }
  return view;
}

function editForm(view: FormView, field: FieldName | 'typed', value: string): AccountView {
  if (field === 'typed' || formBusy(view.submit)) return view;
  const submit = view.submit.status === 'failed' ? EDITING : view.submit;
  if (view.kind === 'signIn' && field === 'email') return { ...view, email: value, submit };
  if (view.kind === 'signIn' && field === 'password') return { ...view, password: value, submit };
  if (view.kind === 'create' && field === 'username') return { ...view, username: value, submit };
  if (view.kind === 'create' && field === 'email') return { ...view, email: value, submit };
  if (view.kind === 'create' && field === 'password') return { ...view, password: value, submit };
  if (view.kind === 'forgot' && field === 'email') return { ...view, email: value, submit };
  if (view.kind === 'setNewPassword' && field === 'password') return { ...view, password: value, submit };
  return view;
}

function submitForm(view: FormView): AccountView {
  if (formBusy(view.submit)) return view;
  const failure = mistakeIn(view);
  if (failure) {
    if (view.submit.status === 'failed' && view.submit.failure === failure) return view;
    return { ...view, submit: { status: 'failed', failure } };
  }
  const submit: Submit = { status: 'submitting' };
  // Keyboards add a space after a suggested address.
  return 'email' in view ? { ...view, email: view.email.trim(), submit } : { ...view, submit };
}

function mistakeIn(view: FormView): SubmitFailure | null {
  if (view.kind === 'create' && view.username !== '' && !isValidUsernameFormat(view.username)) return 'invalidUsername';
  if ('email' in view && view.email.trim() === '') return 'emailMissing';
  if (view.kind === 'signIn' && view.password === '') return 'passwordMissing';
  if ((view.kind === 'create' || view.kind === 'setNewPassword') && view.password.length < PASSWORD_MIN) return 'weakPassword';
  return null;
}

function applyLinkFailure(view: AccountView, failure: SubmitFailure, resend?: LinkEmail): AccountView {
  // A second tap on the reset link must not take away the session that the first tap opened.
  if (view.kind === 'setNewPassword') return view;
  if (formStatus(view) === 'submitting' || formStatus(view) === 'oauth') return view;
  if (view.kind === 'username' && view.submit.status === 'submitting') return view;
  if (resend) {
    const form: AccountView = { kind: 'forgot', email: '', submit: { status: 'failed', failure } };
    return resend === 'confirmSignUp' ? { ...form, confirm: true } : form;
  }
  if (view.kind !== 'signIn' && view.kind !== 'create' && view.kind !== 'forgot') return view;
  return { ...view, submit: { status: 'failed', failure } };
}

function applyAuth(view: FormView, result: AuthResult): AccountView {
  if (!formBusy(view.submit)) return view;
  if (view.kind === 'setNewPassword' && view.sessionEnded) return savedSignIn();
  if (!result.ok) {
    if (result.failure === 'oauthCancelled') return { ...view, submit: EDITING };
    if (result.failure === 'wrongCredentials' && view.kind === 'signIn') {
      return { ...view, password: '', submit: { status: 'failed', failure: 'wrongCredentials' } };
    }
    const failed: Submit = {
      status: 'failed', failure: result.failure,
      ...(view.submit.status === 'oauth' ? { provider: view.submit.provider } : {})
    };
    return view.kind === 'setNewPassword' ? { ...view, submit: failed, exit: 'offered' } : { ...view, submit: failed };
  }
  if ('identity' in result) {
    if (view.kind === 'setNewPassword') return { kind: 'passwordSaved', identity: result.identity };
    if (result.usernameFailed) {
      const typed = view.kind === 'create' ? view.username : '';
      return settleUsername(openUsername(result.identity, result.requestedUsername ?? typed), result.usernameFailed);
    }
    if (view.kind === 'signIn' || view.kind === 'create') {
      if (result.identity.username === null && result.profileRead === true) return openUsername(result.identity);
      return { kind: 'signedIn', identity: result.identity, signingOut: false };
    }
    return view;
  }
  if ((view.kind === 'create' || view.kind === 'forgot') && result.pending === 'confirmSignUp') {
    return { kind: 'inbox', reason: 'confirmSignUp', email: view.email };
  }
  if (view.kind === 'forgot' && result.pending === 'passwordReset') {
    return { kind: 'inbox', reason: 'passwordReset', email: view.email };
  }
  return view;
}

function navigate(view: AccountView, to: 'signIn' | 'create' | 'forgot'): AccountView {
  if (view.kind === 'signIn' && to !== 'signIn') return blank(to);
  if ((view.kind === 'create' || view.kind === 'forgot' || view.kind === 'inbox') && to === 'signIn') return blank('signIn');
  return view;
}

function blank(to: 'signIn' | 'create' | 'forgot'): AccountView {
  if (to === 'create') return { kind: 'create', username: '', email: '', password: '', submit: EDITING };
  if (to === 'forgot') return { kind: 'forgot', email: '', submit: EDITING };
  return { kind: 'signIn', email: '', password: '', submit: EDITING };
}

function openUsername(identity: Identity, draft = ''): UsernameView {
  return {
    kind: 'username', identity, draft, mode: 'first',
    availability: { status: 'unchecked' }, submit: { status: 'editing' }
  };
}

function reduceUsername(view: UsernameView, event: AccountEvent): AccountView {
  if (event.type === 'signedOut') return initialView(null);
  if (event.type === 'usernameChecked') {
    if (event.value !== view.draft) return view;
    return { ...view, availability: { status: 'settled', value: event.value, reply: event.result.status } };
  }
  if (view.submit.status === 'submitting') {
    return event.type === 'usernameSettled' ? settleUsername(view, event.result) : view;
  }
  if (event.type === 'usernameEdited') return editUsername(view, event.value);
  if (event.type === 'usernameSaved') {
    return saveBlocked(view) ? view : { ...view, submit: { status: 'submitting' } };
  }
  if (event.type === 'usernameSkipped') {
    const identity = view.mode === 'change' ? view.identity : { ...view.identity, username: null };
    return { kind: 'signedIn', identity, signingOut: false };
  }
  return view;
}

function editUsername(view: UsernameView, value: string): UsernameView {
  const submit: UsernameSubmit = view.submit.status === 'failed' && view.submit.failure === 'too_soon' ? view.submit : { status: 'editing' };
  if (!isValidUsernameFormat(value)) return { ...view, draft: value, submit, availability: { status: 'unchecked' } };
  return { ...view, draft: value, submit, availability: { status: 'checking', value } };
}

export function usernameSaveBlocked(view: AccountView): boolean {
  return view.kind === 'username' && saveBlocked(view);
}

function saveBlocked(view: UsernameView): boolean {
  if (!isValidUsernameFormat(view.draft) || view.draft === view.identity.username) return true;
  if (view.submit.status === 'failed' && view.submit.failure === 'too_soon') return true;
  const found = view.availability;
  if (found.status !== 'settled' || found.value !== view.draft) return false;
  return found.reply === 'taken' || found.reply === 'reserved' || found.reply === 'invalid';
}

function settleUsername(view: UsernameView, result: SetUsernameResult): AccountView {
  if (result.ok) {
    const identity = { ...view.identity, username: result.username };
    return view.mode === 'change' ? { kind: 'usernameSaved', identity } : { kind: 'signedIn', identity, signingOut: false };
  }
  if (result.reason === 'taken' || result.reason === 'reserved' || result.reason === 'invalid') {
    return {
      ...view,
      submit: { status: 'failed', failure: result.reason },
      availability: { status: 'settled', value: view.draft, reply: result.reason }
    };
  }
  if (result.reason === 'too_soon') return stopChecking(view, { status: 'failed', failure: 'too_soon', retryAt: result.retryAt });
  return stopChecking(view, { status: 'failed', failure: 'network' });
}

function stopChecking(view: UsernameView, submit: UsernameSubmit): UsernameView {
  if (view.availability.status !== 'checking') return { ...view, submit };
  return { ...view, submit, availability: { status: 'settled', value: view.draft, reply: 'error' } };
}

function checking(view: AccountView): string | null {
  return view.kind === 'username' && view.availability.status === 'checking' ? view.availability.value : null;
}

function formBusy(submit: Submit): boolean {
  return submit.status === 'submitting' || submit.status === 'oauth';
}

function signingOut(view: AccountView): boolean {
  return (view.kind === 'signedIn' && view.signingOut) || (view.kind === 'setNewPassword' && view.exit === 'signingOut');
}

function sessionLocked(view: AccountView): boolean {
  return signingOut(view) || (view.kind === 'deleteAccount' && view.deletion.phase === 'deleting');
}

function formStatus(view: AccountView): Submit['status'] | null {
  return view.kind === 'signIn' || view.kind === 'create' || view.kind === 'forgot' || view.kind === 'setNewPassword'
    ? view.submit.status
    : null;
}

function entered(prev: AccountView, next: AccountView, status: 'submitting' | 'oauth'): boolean {
  return formStatus(next) === status && (formStatus(prev) !== status || prev.kind !== next.kind);
}
