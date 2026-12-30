import { describe, expect, it } from '@jest/globals';

import {
  DELETE_WORD,
  canDismiss,
  canLeaveNewPassword,
  effectFor,
  initialView,
  isDeleteArmed,
  reduce,
  type AccountEvent,
  type AccountView,
  type AuthResult,
  type DeleteResult,
  type Identity,
  type Submit,
  usernameSaveBlocked
} from '../accountMachine';
import { isValidUsernameFormat } from '../usernameFormat';

type Assert<T extends true> = T;
type IncludesDisplayName = 'displayName' extends keyof Extract<AccountView, { kind: 'create' }>
  ? true
  : false;
type StoresCancel = 'oauthCancelled' extends Extract<Submit, { status: 'failed' }>['failure']
  ? true
  : false;

const editing: Submit = { status: 'editing' };

const ada: Identity = {
  id: 'learner-1',
  email: 'ada@example.com',
  username: 'Elise',
  provider: 'email'
};

const googleAda: Identity = { ...ada, provider: 'google' };

function signIn(submit: Submit = editing): AccountView {
  return { kind: 'signIn', email: 'ada@example.com', password: 'secret', submit };
}

function create(username = 'Élise_1', submit: Submit = editing): AccountView {
  return { kind: 'create', username, email: 'ada@example.com', password: 'secret12', submit };
}

function forgot(submit: Submit = editing): AccountView {
  return { kind: 'forgot', email: 'ada@example.com', submit };
}

function setNewPassword(submit: Submit = editing): AccountView {
  return { kind: 'setNewPassword', password: 'newer-secret', submit };
}

function signedIn(signingOut = false): AccountView {
  return { kind: 'signedIn', identity: ada, signingOut };
}

function confirmDelete(typed = '', failure?: 'network' | 'unknown'): AccountView {
  return {
    kind: 'deleteAccount',
    identity: ada,
    deletion: failure ? { phase: 'confirm', typed, failure } : { phase: 'confirm', typed }
  };
}

function deleting(): AccountView {
  return { kind: 'deleteAccount', identity: ada, deletion: { phase: 'deleting' } };
}

function step(view: AccountView, event: AccountEvent) {
  const next = reduce(view, event);
  return { next, effect: effectFor(view, next) };
}

function submitOf(view: AccountView): Submit {
  if (
    view.kind === 'signIn' ||
    view.kind === 'create' ||
    view.kind === 'forgot' ||
    view.kind === 'setNewPassword'
  ) {
    return view.submit;
  }
  throw new Error(view.kind);
}

describe('isValidUsernameFormat', () => {
  const letters = 'ÀÂÄÇÉÈÊËÎÏÔÖÙÛÜŸàâäçéèêëîïôöùûüÿ';

  it('accepts Élise_1 and each letter from the French whitelist', () => {
    expect(isValidUsernameFormat('Élise_1')).toBe(true);
    expect(isValidUsernameFormat('abc')).toBe(true);
    expect(isValidUsernameFormat('A1_')).toBe(true);
    for (const letter of letters) {
      expect(isValidUsernameFormat(`${letter}ab`)).toBe(true);
    }
  });

  it('rejects a non-letter start, a short name, a hyphen, æ, œ, and emoji', () => {
    expect(isValidUsernameFormat('1logan')).toBe(false);
    expect(isValidUsernameFormat('ab')).toBe(false);
    expect(isValidUsernameFormat('a-b')).toBe(false);
    expect(isValidUsernameFormat('a b')).toBe(false);
    expect(isValidUsernameFormat('Æsop')).toBe(false);
    expect(isValidUsernameFormat('æsop')).toBe(false);
    expect(isValidUsernameFormat('Œdipe')).toBe(false);
    expect(isValidUsernameFormat('œdipe')).toBe(false);
    expect(isValidUsernameFormat('abc😀')).toBe(false);
    expect(isValidUsernameFormat('Ábc')).toBe(false);
    expect(isValidUsernameFormat('Εlise')).toBe(false);
    expect(isValidUsernameFormat('Еlise')).toBe(false);
    expect(isValidUsernameFormat('')).toBe(false);
    expect(isValidUsernameFormat(' Élise_1')).toBe(false);
    expect(isValidUsernameFormat('Élise_1 ')).toBe(false);
  });

  it('counts length after NFC, so 20 passes and 21 fails', () => {
    expect(isValidUsernameFormat('a'.repeat(20))).toBe(true);
    expect(isValidUsernameFormat('a'.repeat(21))).toBe(false);

    const nfc20 = `e\u0301${'b'.repeat(19)}`;
    const nfc21 = `e\u0301${'b'.repeat(20)}`;
    expect(nfc20.length).toBe(21);
    expect(nfc20.normalize('NFC').length).toBe(20);
    expect(isValidUsernameFormat(nfc20)).toBe(true);
    expect(nfc21.normalize('NFC').length).toBe(21);
    expect(isValidUsernameFormat(nfc21)).toBe(false);
  });
});

describe('account types', () => {
  it('has no displayName on create', () => {
    const noDisplayName: Assert<IncludesDisplayName extends false ? true : false> = true;
    const noCancel: Assert<StoresCancel extends false ? true : false> = true;
    expect(noDisplayName).toBe(true);
    expect(noCancel).toBe(true);
  });
});

describe('initial view', () => {
  it('opens a guest on sign in and a learner on signed in', () => {
    expect(initialView(null)).toEqual({ kind: 'signIn', email: '', password: '', submit: editing });
    expect(initialView(ada)).toEqual({ kind: 'signedIn', identity: ada, signingOut: false });
  });
});

describe('sign in', () => {
  it('edits email and password, and ignores a username edit', () => {
    const view = signIn();
    expect(reduce(view, { type: 'edited', field: 'email', value: 'bea@example.com' })).toEqual({
      ...view,
      email: 'bea@example.com'
    });
    expect(reduce(view, { type: 'edited', field: 'password', value: 'next' })).toEqual({
      ...view,
      password: 'next'
    });
    expect(reduce(view, { type: 'edited', field: 'username', value: 'Bea' })).toBe(view);
  });

  it('ignores an edit while sign-in is submitting', () => {
    const submitting = reduce(signIn(), { type: 'submitted' });
    expect(reduce(submitting, { type: 'edited', field: 'email', value: 'bea@example.com' })).toBe(
      submitting
    );
  });

  it('drops navigation while a form is submitting or in oauth', () => {
    const submitting = reduce(create('Élise_1'), { type: 'submitted' });
    const stayed = reduce(submitting, { type: 'navigated', to: 'signIn' });
    expect(stayed).toBe(submitting);
    expect(reduce(stayed, {
      type: 'authSettled',
      result: { ok: true, identity: ada }
    })).toEqual(signedIn());

    const oauth = reduce(signIn(), { type: 'providerChosen', provider: 'google' });
    expect(reduce(oauth, { type: 'navigated', to: 'forgot' })).toBe(oauth);
  });

  it('blocks dismiss while a form is submitting or in oauth', () => {
    expect(canDismiss(reduce(signIn(), { type: 'submitted' }))).toBe(false);
    expect(canDismiss(reduce(forgot(), { type: 'submitted' }))).toBe(false);
    expect(canDismiss(reduce(create(), { type: 'providerChosen', provider: 'google' }))).toBe(false);
    expect(canDismiss(signIn())).toBe(true);
  });

  it('submits once, drops a second submit, and asks for signIn', () => {
    const first = step(signIn(), { type: 'submitted' });
    expect(first.next).toEqual({ ...signIn(), submit: { status: 'submitting' } });
    expect(first.effect).toEqual({
      run: 'signIn',
      email: 'ada@example.com',
      password: 'secret'
    });
    expect(reduce(first.next, { type: 'submitted' })).toBe(first.next);
  });

  it('keeps a Google sign-in when the sheet closes before it settles', () => {
    const oauth = reduce(signIn(), { type: 'providerChosen', provider: 'google' });
    const closed = reduce(oauth, { type: 'opened', identity: null });
    expect(reduce(closed, { type: 'authSettled', result: { ok: true, identity: googleAda } })).toEqual({
      kind: 'signedIn',
      identity: googleAda,
      signingOut: false
    });
  });

  it('locks the form while Google sign-in is in progress', () => {
    const started = step(signIn(), { type: 'providerChosen', provider: 'google' });
    expect(started.next).toEqual({
      ...signIn(),
      submit: { status: 'oauth', provider: 'google' }
    });
    expect(started.effect).toEqual({ run: 'signInWithProvider', provider: 'google' });
    expect(reduce(started.next, { type: 'submitted' })).toBe(started.next);
    expect(reduce(started.next, { type: 'providerChosen', provider: 'google' })).toBe(started.next);
    expect(reduce(started.next, { type: 'edited', field: 'email', value: 'x' })).toBe(started.next);
  });

  it.each([signIn(), create(''), forgot()])('sends the $kind email without the spaces around it', (view) => {
    const sent = step({ ...view, email: ' ada@example.com ' } as AccountView, { type: 'submitted' });
    expect(sent.next).toMatchObject({ email: 'ada@example.com', submit: { status: 'submitting' } });
    expect(sent.effect).toMatchObject({ email: 'ada@example.com' });
  });

  it('asks for the missing email or password, and takes a short password', () => {
    const send = (fields: { email?: string; password?: string }) => submitOf(reduce({ ...signIn(), ...fields } as AccountView, { type: 'submitted' }));
    expect(send({ email: '', password: '' })).toEqual({ status: 'failed', failure: 'emailMissing' });
    expect(send({ password: '' })).toEqual({ status: 'failed', failure: 'passwordMissing' });
    expect(send({ password: 'abc' })).toEqual({ status: 'submitting' });
  });

  it('runs Apple like Google: it locks the other ways in and a failure names Apple', () => {
    for (const form of [signIn(), create()]) {
      const started = step(form, { type: 'providerChosen', provider: 'apple' });
      expect(submitOf(started.next)).toEqual({ status: 'oauth', provider: 'apple' });
      expect(started.effect).toEqual({ run: 'signInWithProvider', provider: 'apple' });
      expect(canDismiss(started.next)).toBe(false);
      for (const event of [{ type: 'providerChosen', provider: 'google' }, { type: 'submitted' }, { type: 'edited', field: 'email', value: 'x' }] as const) {
        expect(reduce(started.next, event)).toBe(started.next);
      }
      expect(submitOf(reduce(started.next, { type: 'authSettled', result: { ok: false, failure: 'oauthCancelled' } }))).toEqual({ status: 'editing' });
      expect(submitOf(reduce(started.next, { type: 'authSettled', result: { ok: false, failure: 'oauthFailed' } }))).toEqual({
        status: 'failed', failure: 'oauthFailed', provider: 'apple'
      });
      const first: Identity = { ...ada, provider: 'apple', username: null };
      expect(reduce(started.next, { type: 'authSettled', result: { ok: true, profileRead: true, identity: first } })).toMatchObject({
        kind: 'username', draft: '', mode: 'first'
      });
    }
  });

  it('settles a password sign-in to signed in, a failure, or a cancelled Google attempt', () => {
    const submitting = reduce(signIn(), { type: 'submitted' });
    const oauth = reduce(signIn(), { type: 'providerChosen', provider: 'google' });
    const ok: AuthResult = { ok: true, identity: googleAda };
    expect(step(oauth, { type: 'authSettled', result: ok })).toEqual({
      next: { kind: 'signedIn', identity: googleAda, signingOut: false },
      effect: null
    });
    expect(reduce(submitting, { type: 'authSettled', result: ok }).kind).toBe('signedIn');

    const failed = reduce(submitting, {
      type: 'authSettled',
      result: { ok: false, failure: 'wrongCredentials' }
    });
    expect(failed).toEqual({
      ...signIn(),
      password: '',
      submit: { status: 'failed', failure: 'wrongCredentials' }
    });
    expect(effectFor(submitting, failed)).toBeNull();

    const cancelled = reduce(oauth, {
      type: 'authSettled',
      result: { ok: false, failure: 'oauthCancelled' }
    });
    expect(cancelled).toEqual(signIn());
    expect(reduce(oauth, {
      type: 'authSettled',
      result: { ok: false, failure: 'oauthFailed' }
    })).toEqual({ ...signIn(), submit: { status: 'failed', failure: 'oauthFailed', provider: 'google' } });
  });

  it('clears a failure on the next edit', () => {
    const failed = signIn({ status: 'failed', failure: 'wrongCredentials' });
    expect(reduce(failed, { type: 'edited', field: 'password', value: 'again' })).toEqual({
      ...signIn(),
      password: 'again'
    });
  });

  it('leaves for create and forgot, and ignores an unmatched settle', () => {
    expect(reduce(signIn(), { type: 'navigated', to: 'create' })).toEqual({
      kind: 'create',
      username: '',
      email: '',
      password: '',
      submit: editing
    });
    expect(reduce(signIn(), { type: 'navigated', to: 'forgot' })).toEqual({
      kind: 'forgot',
      email: '',
      submit: editing
    });
    const submitting = reduce(signIn(), { type: 'submitted' });
    const pending: AuthResult = { ok: true, pending: 'confirmSignUp' };
    expect(reduce(submitting, { type: 'authSettled', result: pending })).toBe(submitting);
    expect(canDismiss(signIn())).toBe(true);
  });
});

describe('create account', () => {
  it('submits a valid username and an empty username', () => {
    const valid = step(create('Élise_1'), { type: 'submitted' });
    expect(submitOf(valid.next)).toEqual({ status: 'submitting' });
    expect(valid.effect).toEqual({
      run: 'signUp',
      email: 'ada@example.com',
      password: 'secret12',
      username: 'Élise_1'
    });

    const empty = step(create(''), { type: 'submitted' });
    expect(submitOf(empty.next)).toEqual({ status: 'submitting' });
    expect(empty.effect).toEqual({
      run: 'signUp',
      email: 'ada@example.com',
      password: 'secret12',
      username: null
    });
  });

  it('asks for the email first, then for 8 characters, and sends nothing', () => {
    const blank = { ...create(''), email: ' ', password: '' } as AccountView;
    const noEmail = step(blank, { type: 'submitted' });
    expect(noEmail.next).toEqual({ ...blank, submit: { status: 'failed', failure: 'emailMissing' } });
    const short = step({ ...create(''), password: 'secret1' } as AccountView, { type: 'submitted' });
    expect(submitOf(short.next)).toEqual({ status: 'failed', failure: 'weakPassword' });
    expect([noEmail.effect, short.effect]).toEqual([null, null]);
  });

  it('does not trim a username, so spaces stay invalid', () => {
    const view = create(' Élise_1');
    const result = step(view, { type: 'submitted' });
    expect(result.next).toEqual({
      ...view,
      submit: { status: 'failed', failure: 'invalidUsername' }
    });
    expect(result.effect).toBeNull();
  });

  it('keeps an invalid username on the form and emits no effect', () => {
    const view = create('1logan');
    const result = step(view, { type: 'submitted' });
    expect(result.next).toEqual({
      ...view,
      submit: { status: 'failed', failure: 'invalidUsername' }
    });
    expect(result.effect).toBeNull();
    expect(reduce(result.next, { type: 'submitted' })).toBe(result.next);
  });

  it('clears invalidUsername on the next edit, then submits', () => {
    const failed = create('1logan', { status: 'failed', failure: 'invalidUsername' });
    const edited = reduce(failed, { type: 'edited', field: 'username', value: 'Élise_1' });
    expect(edited).toEqual(create('Élise_1'));
    expect(step(edited, { type: 'submitted' }).effect?.run).toBe('signUp');
  });

  it('sends a sign-up with no session to the confirm inbox, and a session to signed in', () => {
    const submitting = reduce(create(), { type: 'submitted' });
    expect(reduce(submitting, {
      type: 'authSettled',
      result: { ok: true, pending: 'confirmSignUp' }
    })).toEqual({ kind: 'inbox', reason: 'confirmSignUp', email: 'ada@example.com' });
    expect(reduce(submitting, {
      type: 'authSettled',
      result: { ok: true, identity: ada }
    })).toEqual(signedIn());
    expect(reduce(submitting, {
      type: 'authSettled',
      result: { ok: true, pending: 'passwordReset' }
    })).toBe(submitting);
  });

  it('offers Google, returns to sign in, and drops a submit while submitting', () => {
    const oauth = step(create(), { type: 'providerChosen', provider: 'google' });
    expect(submitOf(oauth.next)).toEqual({ status: 'oauth', provider: 'google' });
    expect(oauth.effect).toEqual({ run: 'signInWithProvider', provider: 'google' });
    expect(reduce(create(), { type: 'navigated', to: 'signIn' })).toEqual({
      kind: 'signIn',
      email: '',
      password: '',
      submit: editing
    });
    const submitting = reduce(create(), { type: 'submitted' });
    expect(reduce(submitting, { type: 'submitted' })).toBe(submitting);
    expect(reduce(oauth.next, { type: 'edited', field: 'email', value: 'x' })).toBe(oauth.next);
    expect(canDismiss(create())).toBe(true);
  });
});

describe('forgot password and inbox', () => {
  it('sends a reset and opens the password-reset inbox', () => {
    const started = step(forgot(), { type: 'submitted' });
    expect(submitOf(started.next)).toEqual({ status: 'submitting' });
    expect(started.effect).toEqual({ run: 'sendReset', email: 'ada@example.com' });
    expect(reduce(started.next, { type: 'submitted' })).toBe(started.next);
    expect(reduce(started.next, {
      type: 'authSettled',
      result: { ok: true, pending: 'passwordReset' }
    })).toEqual({ kind: 'inbox', reason: 'passwordReset', email: 'ada@example.com' });
    expect(reduce(started.next, {
      type: 'authSettled',
      result: { ok: false, failure: 'network' }
    })).toEqual({ ...forgot(), submit: { status: 'failed', failure: 'network' } });
  });

  it('clears a forgot failure on edit and returns to a blank sign-in form', () => {
    const failed = forgot({ status: 'failed', failure: 'network' });
    expect(reduce(failed, { type: 'edited', field: 'email', value: 'bea@example.com' })).toEqual({
      kind: 'forgot',
      email: 'bea@example.com',
      submit: editing
    });
    expect(reduce(forgot(), { type: 'navigated', to: 'signIn' })).toEqual({
      kind: 'signIn',
      email: '',
      password: '',
      submit: editing
    });
    const guest = forgot();
    expect(reduce(guest, { type: 'providerChosen', provider: 'google' })).toBe(guest);
    expect(canDismiss(forgot())).toBe(true);
  });

  it('lets the inbox return to sign in and ignores submit', () => {
    const inbox: AccountView = { kind: 'inbox', reason: 'confirmSignUp', email: 'ada@example.com' };
    expect(reduce(inbox, { type: 'navigated', to: 'signIn' })).toEqual({
      kind: 'signIn',
      email: '',
      password: '',
      submit: editing
    });
    expect(reduce(inbox, { type: 'submitted' })).toBe(inbox);
    expect(reduce(inbox, { type: 'navigated', to: 'create' })).toBe(inbox);
    expect(canDismiss(inbox)).toBe(true);
  });
});

describe('recovery password', () => {
  it('shows a link failure on the sign-in form', () => {
    expect(reduce(signIn(), { type: 'linkFailed', failure: 'network' })).toEqual({
      kind: 'signIn',
      email: 'ada@example.com',
      password: 'secret',
      submit: { status: 'failed', failure: 'network' }
    });
  });

  it('asks for the email on a form that sends a new link', () => {
    for (const from of [signIn(), signedIn(), forgot()]) {
      const reset = reduce(from, { type: 'linkFailed', failure: 'linkExpired', resend: 'passwordReset' });
      expect(reset).toEqual({ kind: 'forgot', email: '', submit: { status: 'failed', failure: 'linkExpired' } });
      const confirm = reduce(from, { type: 'linkFailed', failure: 'linkExpired', resend: 'confirmSignUp' });
      const sent = step(reduce(confirm, { type: 'edited', field: 'email', value: 'ada@example.com' }), { type: 'submitted' });
      expect(sent.effect).toEqual({ run: 'sendConfirm', email: 'ada@example.com' });
      expect(reduce(sent.next, { type: 'authSettled', result: { ok: true, pending: 'confirmSignUp' } }))
        .toEqual({ kind: 'inbox', reason: 'confirmSignUp', email: 'ada@example.com' });
    }
  });

  it('keeps Set new password open when the reset link is tapped again', () => {
    const view = setNewPassword();
    expect(reduce(view, { type: 'linkFailed', failure: 'linkExpired', resend: 'passwordReset' })).toBe(view);
  });

  it('does not disturb a form that is being sent', () => {
    const busy = reduce(signIn(), { type: 'submitted' });
    expect(reduce(busy, { type: 'linkFailed', failure: 'linkExpired', resend: 'confirmSignUp' })).toBe(busy);
  });

  it('enters setNewPassword only through the recovery link', () => {
    expect(reduce(signIn(), { type: 'recoveryLinkOpened' })).toEqual({
      kind: 'setNewPassword',
      password: '',
      submit: editing
    });
    expect(reduce(signedIn(), { type: 'recoveryLinkOpened' })).toEqual({
      kind: 'setNewPassword',
      password: '',
      submit: editing
    });
  });

  it('saves a new password and ignores navigation', () => {
    const view = setNewPassword();
    const started = step(view, { type: 'submitted' });
    expect(submitOf(started.next)).toEqual({ status: 'submitting' });
    expect(started.effect).toEqual({ run: 'updatePassword', password: 'newer-secret' });
    expect(reduce(started.next, { type: 'submitted' })).toBe(started.next);
    expect(reduce(started.next, {
      type: 'authSettled',
      result: { ok: true, identity: ada }
    })).toEqual({ kind: 'passwordSaved', identity: ada });
    expect(reduce(started.next, {
      type: 'authSettled',
      result: { ok: true, pending: 'passwordReset' }
    })).toBe(started.next);
    expect(reduce(view, { type: 'navigated', to: 'signIn' })).toBe(view);
    expect(canDismiss(view)).toBe(false);
  });

  it('clears a failure on the next password edit', () => {
    const failed = setNewPassword({ status: 'failed', failure: 'weakPassword' });
    expect(reduce(failed, { type: 'edited', field: 'password', value: 'long-enough' })).toEqual({
      kind: 'setNewPassword',
      password: 'long-enough',
      submit: editing
    });
  });

  it('keeps passwordSaved on screen until the shell closes it', () => {
    const view: AccountView = { kind: 'passwordSaved', identity: ada };
    expect(canDismiss(view)).toBe(false);
    expect(reduce(view, { type: 'submitted' })).toBe(view);
    expect(reduce(view, { type: 'navigated', to: 'signIn' })).toBe(view);
    expect(reduce(view, { type: 'opened', identity: ada })).toEqual(signedIn());
  });
});

describe('signed in, sign out, and delete', () => {
  it('starts sign-out once and then returns to the guest sign-in form', () => {
    const started = step(signedIn(), { type: 'signOutRequested' });
    expect(started.next).toEqual(signedIn(true));
    expect(started.effect).toEqual({ run: 'signOut' });
    expect(canDismiss(started.next)).toBe(false);
    expect(reduce(started.next, { type: 'signOutRequested' })).toBe(started.next);
    const idle = signedIn();
    expect(reduce(idle, { type: 'signedOut' })).toBe(idle);
    expect(step(started.next, { type: 'signedOut' })).toEqual({
      next: { kind: 'signIn', email: '', password: '', submit: editing },
      effect: null
    });
    expect(canDismiss(signedIn())).toBe(true);
  });

  it('opens delete confirm, and ignores delete while signing out', () => {
    expect(reduce(signedIn(), { type: 'deleteRequested' })).toEqual(confirmDelete());
    const signingOut = signedIn(true);
    expect(reduce(signingOut, { type: 'deleteRequested' })).toBe(signingOut);
    const idle = signedIn();
    expect(reduce(idle, { type: 'submitted' })).toBe(idle);
  });

  it('arms delete only when the typed text is DELETE', () => {
    expect(DELETE_WORD).toBe('DELETE');
    expect(isDeleteArmed({ phase: 'confirm', typed: 'DELETE' })).toBe(true);
    expect(isDeleteArmed({ phase: 'confirm', typed: 'delete' })).toBe(false);
    expect(isDeleteArmed({ phase: 'confirm', typed: 'DELETE ' })).toBe(false);
    expect(isDeleteArmed({ phase: 'deleting' })).toBe(false);

    const short = confirmDelete('delete');
    expect(reduce(short, { type: 'deleteConfirmed' })).toBe(short);
    const armed = step(confirmDelete('DELETE'), { type: 'deleteConfirmed' });
    expect(armed.next).toEqual(deleting());
    expect(armed.effect).toEqual({ run: 'deleteAccount', id: ada.id });
    expect(canDismiss(confirmDelete('DELETE'))).toBe(true);
  });

  it('edits the confirmation, clears a failure, and can go back', () => {
    const failed = confirmDelete('DEL', 'network');
    expect(reduce(failed, { type: 'edited', field: 'typed', value: 'DELETE' })).toEqual(
      confirmDelete('DELETE')
    );
    expect(reduce(failed, { type: 'edited', field: 'email', value: 'x' })).toBe(failed);
    expect(reduce(confirmDelete('DELETE'), { type: 'deleteCancelled' })).toEqual(signedIn());
  });

  it('locks the screen while deleting, then finishes or returns with a failure', () => {
    const view = deleting();
    expect(canDismiss(view)).toBe(false);
    expect(reduce(view, { type: 'edited', field: 'typed', value: 'DELETE' })).toBe(view);
    expect(reduce(view, { type: 'deleteCancelled' })).toBe(view);
    expect(reduce(view, { type: 'deleteConfirmed' })).toBe(view);

    const ok: DeleteResult = { ok: true };
    expect(step(view, { type: 'deleteSettled', result: ok })).toEqual({
      next: { kind: 'accountDeleted' },
      effect: null
    });
    expect(reduce(view, { type: 'deleteSettled', result: { ok: false, failure: 'network' } })).toEqual(
      confirmDelete('', 'network')
    );
    expect(reduce(view, { type: 'deleteSettled', result: { ok: false, failure: 'unknown' } })).toEqual(
      confirmDelete('', 'unknown')
    );
    expect(reduce(view, { type: 'deleteSettled', result: { ok: false, failure: 'notSignedIn' } })).toEqual({
      kind: 'signIn',
      email: '',
      password: '',
      submit: editing
    });
  });

  it('shows Account deleted when a delete works after the learner chose Keep my account', () => {
    const kept: AccountView = { kind: 'signedIn', identity: ada, signingOut: false };
    expect(reduce(kept, { type: 'deleteSettled', result: { ok: true, appleRevoked: false } })).toEqual({ kind: 'accountDeleted', appleStaysLinked: true });
    expect(reduce(kept, { type: 'deleteSettled', result: { ok: false, failure: 'network' } })).toEqual(kept);
  });

  it('shows Account deleted from the username too, but not to a Guest or the next learner who signs in', () => {
    const done: AccountEvent = { type: 'deleteSettled', result: { ok: true, appleRevoked: false } };
    const username = reduce({ kind: 'signedIn', identity: ada, signingOut: false }, { type: 'usernameEntryChosen' });
    expect(username.kind).toBe('username');
    expect(reduce(username, done)).toEqual({ kind: 'accountDeleted', appleStaysLinked: true });
    expect(reduce({ kind: 'usernameSaved', identity: { ...ada, username: 'Ada' } }, done)).toEqual({ kind: 'accountDeleted', appleStaysLinked: true });
    expect(reduce(initialView(null), done)).toEqual(initialView(null));
  });

  it('shows the learner who signed in while another account was being deleted', () => {
    const bob = { ...ada, id: 'bob', email: 'bob@example.com' };
    const replaced: AccountEvent = { type: 'deleteSettled', result: { ok: false, failure: 'replaced', identity: bob } };
    for (const view of [deleting(), confirmDelete('', 'network'), signedIn()]) expect(reduce(view, replaced)).toEqual(initialView(bob));
    expect(reduce(deleting(), { type: 'opened', identity: bob })).toEqual(initialView(bob));
    // The answer to the first learner's delete must not end the wait for the delete of the next.
    const next: AccountView = { kind: 'deleteAccount', identity: bob, deletion: { phase: 'deleting' } };
    expect(reduce(next, replaced)).toBe(next);
  });

  it('goes back to the empty question when the learner closes Apple’s sheet', () => {
    expect(reduce(deleting(), { type: 'deleteSettled', result: { ok: false, failure: 'cancelled' } })).toEqual(confirmDelete(''));
  });

  it('keeps deleting through a session clear, then finishes at account deleted', () => {
    const view = deleting();
    const stayed = reduce(view, { type: 'opened', identity: null });
    expect(stayed).toBe(view);
    expect(reduce(stayed, { type: 'deleteSettled', result: { ok: true } })).toEqual({
      kind: 'accountDeleted'
    });
  });

  it('keeps account deleted on screen until the shell closes it', () => {
    const view: AccountView = { kind: 'accountDeleted' };
    expect(canDismiss(view)).toBe(false);
    expect(reduce(view, { type: 'navigated', to: 'signIn' })).toBe(view);
    expect(reduce(view, { type: 'opened', identity: null })).toEqual({
      kind: 'signIn',
      email: '',
      password: '',
      submit: editing
    });
  });
});

describe('ignored events', () => {
  const cases: [string, AccountView, AccountEvent][] = [
    ['signIn', signIn(), { type: 'deleteConfirmed' }],
    ['create', create(), { type: 'signOutRequested' }],
    ['forgot', forgot(), { type: 'providerChosen', provider: 'google' }],
    ['inbox', { kind: 'inbox', reason: 'passwordReset', email: 'ada@example.com' }, { type: 'submitted' }],
    ['setNewPassword', setNewPassword(), { type: 'navigated', to: 'create' }],
    ['passwordSaved', { kind: 'passwordSaved', identity: ada }, { type: 'submitted' }],
    ['signedIn', signedIn(), { type: 'submitted' }],
    ['delete confirm', confirmDelete('DELETE'), { type: 'providerChosen', provider: 'google' }],
    ['deleting', deleting(), { type: 'edited', field: 'typed', value: 'DELETE' }],
    ['accountDeleted', { kind: 'accountDeleted' }, { type: 'navigated', to: 'signIn' }]
  ];

  it.each(cases)('ignores an illegal event on %s', (_name, view, event) => {
    expect(reduce(view, event)).toBe(view);
  });
});

describe('opened', () => {
  it('replaces the current view from the session', () => {
    expect(reduce(confirmDelete('DELETE'), { type: 'opened', identity: null }).kind).toBe('signIn');
    expect(reduce(signIn(), { type: 'opened', identity: ada })).toEqual(signedIn());
  });

  it('opens the first username step only for a successful read with no name', () => {
    const nameless: Identity = { ...ada, username: null };
    expect(reduce(signIn(), { type: 'opened', identity: nameless, profileRead: true }).kind).toBe('username');
    expect(reduce(signIn(), { type: 'opened', identity: nameless, profileRead: false }).kind).toBe('signedIn');
    expect(reduce(signIn(), { type: 'opened', identity: nameless }).kind).toBe('signedIn');
    expect(reduce(signIn(), { type: 'opened', identity: ada, profileRead: true }).kind).toBe('signedIn');
  });

  it('ignores opened while deleting or signing out', () => {
    const deletingView = deleting();
    const signingOut = signedIn(true);
    expect(reduce(deletingView, { type: 'opened', identity: null })).toBe(deletingView);
    expect(reduce(signingOut, { type: 'opened', identity: null })).toBe(signingOut);
  });

  it('ignores a recovery link while deleting or signing out', () => {
    const deletingView = deleting();
    const signingOut = signedIn(true);
    expect(reduce(deletingView, { type: 'recoveryLinkOpened' })).toBe(deletingView);
    expect(reduce(signingOut, { type: 'recoveryLinkOpened' })).toBe(signingOut);
  });
});

describe('username step', () => {
  const unnamed: Identity = { ...googleAda, username: null };
  const emailUnnamed: Identity = { ...ada, username: null };

  function arrived(identity: Identity, profileRead = true) {
    const oauth = reduce(signIn(), { type: 'providerChosen', provider: 'google' });
    return reduce(oauth, { type: 'authSettled', result: { ok: true, identity, profileRead } });
  }

  function blankStep(identity: Identity = unnamed): AccountView {
    return {
      kind: 'username',
      identity,
      draft: '',
      availability: { status: 'unchecked' },
      submit: { status: 'editing' },
      mode: 'first'
    };
  }

  it('opens the step after Google or email when the profile read is null, and signed in when a name exists', () => {
    expect(arrived(unnamed)).toEqual(blankStep());
    expect(arrived(googleAda).kind).toBe('signedIn');

    const submitting = reduce(signIn(), { type: 'submitted' });
    expect(reduce(submitting, {
      type: 'authSettled',
      result: { ok: true, identity: emailUnnamed, profileRead: true }
    })).toEqual(blankStep(emailUnnamed));
  });

  it('stays signed in when the profile read failed, even if the username is null', () => {
    expect(arrived(unnamed, false)).toEqual({
      kind: 'signedIn',
      identity: unnamed,
      signingOut: false
    });
  });

  it('checks a valid draft and ignores a reply for an older value', () => {
    const checking = step(blankStep(), { type: 'usernameEdited', value: 'Ada' });
    expect(checking.effect).toEqual({ run: 'checkUsername', value: 'Ada' });
    expect(checking.next).toMatchObject({
      draft: 'Ada',
      availability: { status: 'checking', value: 'Ada' }
    });

    const tooShort = step(blankStep(), { type: 'usernameEdited', value: 'Ad' });
    expect(tooShort.effect).toBeNull();
    expect(tooShort.next).toMatchObject({ availability: { status: 'unchecked' } });

    const stale = reduce(checking.next, {
      type: 'usernameChecked',
      value: 'Ad',
      result: { status: 'taken' }
    });
    expect(stale).toBe(checking.next);
    const taken = reduce(checking.next, {
      type: 'usernameChecked',
      value: 'Ada',
      result: { status: 'taken' }
    });
    expect(taken).toMatchObject({
      availability: { status: 'settled', value: 'Ada', reply: 'taken' }
    });
  });

  it('disables Save only for a bad format or a taken, reserved, or invalid reply', () => {
    const cases: { value: string; result?: { status: 'available' | 'current' | 'error' | 'taken' | 'reserved' | 'invalid' }; saves: boolean }[] = [
      { value: 'Ad', saves: false },
      { value: 'Ada', saves: true },
      { value: 'Ada', result: { status: 'available' }, saves: true },
      { value: 'Ada', result: { status: 'current' }, saves: true },
      { value: 'Ada', result: { status: 'error' }, saves: true },
      { value: 'Ada', result: { status: 'taken' }, saves: false },
      { value: 'Ada', result: { status: 'reserved' }, saves: false },
      { value: 'Ada', result: { status: 'invalid' }, saves: false }
    ];
    for (const sample of cases) {
      let view = step(blankStep(), { type: 'usernameEdited', value: sample.value }).next;
      if (sample.result) {
        view = reduce(view, { type: 'usernameChecked', value: sample.value, result: sample.result });
      }
      const saved = step(view, { type: 'usernameSaved' });
      expect(saved.effect).toEqual(sample.saves ? { run: 'setUsername', name: sample.value } : null);
    }
  });

  it('skips to signed in with no username and does not call the RPC', () => {
    const skipped = step(blankStep(), { type: 'usernameSkipped' });
    expect(skipped.next).toEqual({ kind: 'signedIn', identity: unnamed, signingOut: false });
    expect(skipped.effect).toBeNull();
  });

  it('keeps a taken reply from Save as the 15C failure and blocks another save', () => {
    const ready = reduce(blankStep(), { type: 'usernameEdited', value: 'Ada' });
    const saving = step(ready, { type: 'usernameSaved' });
    expect(saving.effect).toEqual({ run: 'setUsername', name: 'Ada' });
    const failed = reduce(saving.next, {
      type: 'usernameSettled',
      result: { ok: false, reason: 'taken' }
    });
    expect(failed).toMatchObject({
      submit: { status: 'failed', failure: 'taken' },
      availability: { status: 'settled', value: 'Ada', reply: 'taken' }
    });
    expect(step(failed, { type: 'usernameSaved' }).effect).toBeNull();
    expect(canDismiss(saving.next)).toBe(false);
    expect(canDismiss(ready)).toBe(true);
  });

  it('does not stay on Checking after a network or too_soon save', () => {
    const step = blankStep();
    if (step.kind !== 'username') throw new Error('expected the username step');
    const saving = {
      ...step,
      draft: 'Ada',
      availability: { status: 'checking' as const, value: 'Ada' },
      submit: { status: 'submitting' as const }
    };
    expect(reduce(saving, { type: 'usernameSettled', result: { ok: false, reason: 'network' } })).toMatchObject({
      submit: { status: 'failed', failure: 'network' },
      availability: { status: 'settled', value: 'Ada', reply: 'error' }
    });
    expect(reduce(saving, {
      type: 'usernameSettled',
      result: { ok: false, reason: 'too_soon', retryAt: '2026-12-24T00:00:00.000Z' }
    })).toMatchObject({
      submit: { status: 'failed', failure: 'too_soon', retryAt: '2026-12-24T00:00:00.000Z' },
      availability: { status: 'settled', value: 'Ada', reply: 'error' }
    });
    expect(reduce(saving, {
      type: 'usernameChecked',
      value: 'Ada',
      result: { status: 'available' }
    })).toMatchObject({
      submit: { status: 'submitting' },
      availability: { status: 'settled', value: 'Ada', reply: 'available' }
    });
  });

  it('blocks Save after too_soon, and keeps it blocked, with the retry date, while the learner edits', () => {
    const base = blankStep();
    if (base.kind !== 'username') throw new Error('expected the username step');
    const soon = { ...base, draft: 'Ada', submit: { status: 'failed' as const, failure: 'too_soon' as const, retryAt: '2026-12-24T00:00:00.000Z' } };
    expect(usernameSaveBlocked(soon)).toBe(true);
    expect(step(soon, { type: 'usernameSaved' }).effect).toBeNull();
    expect(usernameSaveBlocked({ ...soon, submit: { status: 'failed', failure: 'network' } })).toBe(false);
    const edited = reduce(soon, { type: 'usernameEdited', value: 'Adam' });
    expect(usernameSaveBlocked(edited)).toBe(true);
    expect(edited).toMatchObject({ draft: 'Adam', submit: soon.submit });
    expect(reduce(edited, { type: 'usernameEdited', value: 'x' })).toMatchObject({ draft: 'x', submit: soon.submit });
  });

  it('clears a network failure when the learner edits the value', () => {
    const base = blankStep();
    if (base.kind !== 'username') throw new Error('expected the username step');
    const failed = { ...base, draft: 'Ada', submit: { status: 'failed' as const, failure: 'network' as const } };
    expect(reduce(failed, { type: 'usernameEdited', value: 'Adam' })).toMatchObject({ submit: { status: 'editing' } });
  });

  it('requires the retry date on a too_soon failure', () => {
    const base = blankStep();
    if (base.kind !== 'username') throw new Error('expected the username step');
    // @ts-expect-error too_soon without retryAt must not type-check
    const missing: AccountView = { ...base, submit: { status: 'failed', failure: 'too_soon' } };
    expect(missing.kind).toBe('username');
  });

  it('keeps the current name when Close skips change mode', () => {
    const named: Identity = { ...unnamed, username: 'Elise' };
    const view: AccountView = { ...(blankStep(named) as Extract<AccountView, { kind: 'username' }>), mode: 'change', draft: 'Elisa' };
    expect(reduce(view, { type: 'usernameSkipped' })).toEqual({ kind: 'signedIn', identity: named, signingOut: false });
  });

  it('stays signed in when a null username has no profileRead flag', () => {
    const oauth = reduce(signIn(), { type: 'providerChosen', provider: 'google' });
    expect(reduce(oauth, { type: 'authSettled', result: { ok: true, identity: unnamed } }).kind).toBe('signedIn');
  });

  it('leaves the username step when the session signs out', () => {
    const guest = { kind: 'signIn', email: '', password: '', submit: { status: 'editing' } };
    expect(reduce(blankStep(), { type: 'signedOut' })).toEqual(guest);
    const saving = { ...blankStep(), draft: 'Ada', submit: { status: 'submitting' as const } };
    expect(reduce(saving, { type: 'signedOut' })).toEqual(guest);
  });
});

describe('create account results', () => {
  const named: Identity = { ...ada, username: 'Élise_1' };
  const unnamed: Identity = { ...ada, username: null };
  const submitting = () => reduce(create('Élise_1'), { type: 'submitted' });

  it('lands in signed in with the name once set_username succeeded', () => {
    expect(reduce(submitting(), { type: 'authSettled', result: { ok: true, identity: named, profileRead: true } }))
      .toEqual({ kind: 'signedIn', identity: named, signingOut: false });
  });

  it('opens the step with the typed value and the taken failure when set_username failed', () => {
    const next = reduce(submitting(), {
      type: 'authSettled',
      result: { ok: true, identity: unnamed, profileRead: false, usernameFailed: { ok: false, reason: 'taken' } }
    });
    expect(next).toEqual({
      kind: 'username', identity: unnamed, draft: 'Élise_1', mode: 'first',
      availability: { status: 'settled', value: 'Élise_1', reply: 'taken' },
      submit: { status: 'failed', failure: 'taken' }
    });
  });

  it('opens the step for an empty username after a successful null read', () => {
    const next = reduce(reduce(create(''), { type: 'submitted' }), {
      type: 'authSettled', result: { ok: true, identity: unnamed, profileRead: true }
    });
    expect(next).toMatchObject({ kind: 'username', draft: '', submit: { status: 'editing' } });
  });

  it('shows the confirm-your-email view for confirmSignUp and runs nothing', () => {
    const { next, effect } = step(submitting(), { type: 'authSettled', result: { ok: true, pending: 'confirmSignUp' } });
    expect(next).toEqual({ kind: 'inbox', reason: 'confirmSignUp', email: 'ada@example.com' });
    expect(effect).toBeNull();
  });

  it.each(['signIn', 'opened'])('opens the step with the name kept since Create account when it was taken, after %s', (way) => {
    const taken = { profileRead: true, usernameFailed: { ok: false, reason: 'taken' }, requestedUsername: 'Élise_1' } as const;
    const next = way === 'opened'
      ? reduce(signIn(), { type: 'opened', identity: unnamed, ...taken })
      : reduce(reduce(signIn(), { type: 'submitted' }), { type: 'authSettled', result: { ok: true, identity: unnamed, ...taken } });
    expect(next).toMatchObject({ kind: 'username', draft: 'Élise_1', submit: { status: 'failed', failure: 'taken' } });
  });

  it('keeps emailTaken and weakPassword on the form', () => {
    for (const failure of ['emailTaken', 'weakPassword'] as const) {
      expect(reduce(submitting(), { type: 'authSettled', result: { ok: false, failure } }))
        .toMatchObject({ kind: 'create', submit: { status: 'failed', failure } });
    }
  });
});

describe('leaving Set new password', () => {
  const failed = (failure: 'network' | 'unknown' = 'network') =>
    reduce(reduce(setNewPassword(), { type: 'submitted' }), { type: 'authSettled', result: { ok: false, failure } });

  it('is offered after a failed save only, and stays offered while the learner types again', () => {
    expect(canLeaveNewPassword(setNewPassword())).toBe(false);
    expect(canLeaveNewPassword(failed())).toBe(true);
    const typing = reduce(failed('unknown'), { type: 'edited', field: 'password', value: 'another-one-1' });
    expect(canLeaveNewPassword(typing)).toBe(true);
    expect(canLeaveNewPassword(reduce(typing, { type: 'submitted' }))).toBe(false);
    expect(canDismiss(failed())).toBe(false);
  });

  it('signs out once, waits for it, and ends as a guest', () => {
    const { next, effect } = step(failed(), { type: 'signOutRequested' });
    expect(effect).toEqual({ run: 'signOut' });
    for (const event of [{ type: 'signOutRequested' }, { type: 'submitted' }, { type: 'recoveryLinkOpened' }, { type: 'opened', identity: ada }] as const) {
      expect(reduce(next, event)).toBe(next);
    }
    expect(reduce(next, { type: 'signedOut' })).toEqual(initialView(null));
  });

  it('does nothing before a save failed', () => {
    const view = setNewPassword();
    expect(step(view, { type: 'signOutRequested' })).toEqual({ next: view, effect: null });
  });
});

describe('sign in after a late password save', () => {
  const settling: AccountView = { kind: 'setNewPassword', password: 'new-password', submit: { status: 'submitting' } };
  const failedView: AccountView = { kind: 'setNewPassword', password: 'new-password', submit: { status: 'failed', failure: 'network' } };
  const late = { type: 'opened', identity: null, passwordSaved: true } as const;
  const noticed = { kind: 'signIn', email: '', password: '', submit: editing, notice: 'passwordSaved' };

  it('opens Sign in with the notice from idle', () => {
    expect(reduce(failedView, late)).toEqual(noticed);
  });

  it('keeps the spinner through a late sign-out, then opens Sign in with the notice when the retry settles', () => {
    const waiting = reduce(settling, late);
    expect(waiting).toMatchObject({ kind: 'setNewPassword', submit: { status: 'submitting' } });
    expect(reduce(waiting, { type: 'authSettled', result: { ok: false, failure: 'unknown' } })).toEqual(noticed);
  });

  it('opens a plain Sign in for an ordinary sign-out', () => {
    expect(reduce(failedView, { type: 'opened', identity: null })).toEqual(initialView(null));
  });
});
