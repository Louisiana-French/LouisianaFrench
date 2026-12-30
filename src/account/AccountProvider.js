import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { AppState, Linking } from 'react-native';

import { AccountModal } from '../components/account/AccountModal';
import { ACCOUNTS_RELEASED } from '../constants/accounts';
import { createSupabaseIdentityConnector } from '../identity/connector';
import { startSendingXp } from '../leaderboard/xpQueue';
import { accentFor } from '../theme/languageAccent';
import { getDefaultLanguage } from '../utils/storage';
import { warn } from '../utils/warn';
import { asProvider } from './accountMachine';
import { useAccountMachine } from './useAccountMachine';

const RESET_ON_CLOSE = new Set(['signIn', 'create', 'forgot', 'inbox']);
const AccountContext = createContext(null);

// Null while accounts are not released.
/**
 * @returns {null | {
 *   identity: import('./accountMachine').Identity | null,
 *   leaderboard: ReturnType<typeof import('../leaderboard/leaderboardRpc').createLeaderboard>,
 *   windowOpen: boolean,
 *   readUsernameAgain(): Promise<boolean>,
 *   open(language: import('../leaderboard/leaderboardRpc').Language, at?: 'create' | 'username'): void
 * }}
 */
export const useAccount = () => useContext(AccountContext);

function asAccountIdentity(identity) {
  if (!identity?.id) return null;
  return {
    id: identity.id,
    email: identity.email || '',
    username: identity.username ?? null,
    provider: asProvider(identity.provider)
  };
}

function ReleasedAccount({ children }) {
  const [connector] = useState(() => createSupabaseIdentityConnector());
  const [identity, setIdentity] = useState(null);
  const [visible, setVisible] = useState(false);
  const [accentColor, setAccentColor] = useState(accentFor('cajun'));
  const [appleAvailable, setAppleAvailable] = useState(false);
  const { view, dispatch } = useAccountMachine(connector.account, null);
  const recovering = useRef(false);
  // A screen sent the learner to the username only. The window closes after it, saved or not.
  const usernameOnly = useRef(false);

  useEffect(() => {
    let live = true;
    function rememberIdentity(next) {
      if (live && !recovering.current) setIdentity(next);
    }
    connector.getIdentity().then(rememberIdentity).catch(warn('Identity could not load'));
    connector.account.appleAvailable().then((available) => live && setAppleAvailable(available)).catch(warn('Apple sign-in could not be checked'));
    const unsubscribe = connector.subscribe(rememberIdentity);

    const checkApple = () => {
      connector.account.checkAppleLink().then((ended) => ended && live && dispatch({ type: 'opened', identity: null })).catch(warn('The link with Apple could not be checked'));
    };
    checkApple();
    const foreground = AppState.addEventListener('change', (state) => state === 'active' && checkApple());
    const stopApple = connector.account.onAppleRevoked(checkApple);

    async function openLink(url) {
      const event = await connector.account.consumeAuthUrl(url);
      if (!live || !event) return;
      if (event.type === 'recoveryLinkOpened') recovering.current = true;
      usernameOnly.current = false;
      dispatch(event);
      // The learner can be on any screen, so the window takes the color of the Language they use.
      const language = await getDefaultLanguage().catch(() => null);
      if (!live) return;
      if (language) setAccentColor(accentFor(language));
      setVisible(true);
    }

    const linkFailed = warn('Account link could not open');
    Linking.getInitialURL().then((url) => (url ? openLink(url) : null)).catch(linkFailed);
    const linking = Linking.addEventListener('url', ({ url }) => {
      openLink(url).catch(linkFailed);
    });

    return () => {
      live = false;
      unsubscribe();
      linking.remove();
      foreground.remove();
      stopApple();
      connector.stop();
    };
  }, [connector, dispatch]);

  // Starts again for each learner who signs in.
  const learnerId = identity?.id;
  useEffect(() => startSendingXp(connector), [connector, learnerId]);

  useEffect(() => {
    if (!usernameOnly.current || (view.kind !== 'signedIn' && view.kind !== 'usernameSaved')) return;
    usernameOnly.current = false;
    setVisible(false);
  }, [view.kind]);

  function close() {
    usernameOnly.current = false;
    setVisible(false);
    if (recovering.current) {
      recovering.current = false;
      connector.getIdentity().then(setIdentity).catch(warn('Identity could not load'));
    }
    if (RESET_ON_CLOSE.has(view.kind)) dispatch({ type: 'opened', identity: null });
  }

  const account = {
    identity,
    leaderboard: connector.leaderboard,
    windowOpen: visible,
    readUsernameAgain: connector.readUsernameAgain,
    // `at` goes past the first screen: to Create an account for a Guest, or to the username.
    open(language, at) {
      setAccentColor(accentFor(language));
      setVisible(true);
      // An account can be deleted after the window closed. The learner still has to see it.
      if (view.kind === 'accountDeleted') return;
      dispatch({ type: 'opened', identity: asAccountIdentity(identity) });
      if (at === 'create') dispatch({ type: 'navigated', to: 'create' });
      if (at === 'username') dispatch({ type: 'usernameEntryChosen' });
      usernameOnly.current = at === 'username';
    }
  };
  // The window sits above every screen, so a link or a screen can open it from anywhere.
  return (
    <AccountContext.Provider value={account}>
      {children}
      <AccountModal accentColor={accentColor} appleAvailable={appleAvailable} dispatch={dispatch} leaderboard={connector.leaderboard} onClose={close} view={view} visible={visible} />
    </AccountContext.Provider>
  );
}

// Sits above the screens, so the app has one Supabase client and answers each account link once.
export function AccountProvider({ children }) {
  return ACCOUNTS_RELEASED ? <ReleasedAccount>{children}</ReleasedAccount> : children;
}
