import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { AppState, Linking } from 'react-native';

import { ACCOUNTS_RELEASED } from '../constants/accounts';
import { createSupabaseIdentityConnector } from '../identity/connector';
import { startSendingXp } from '../leaderboard/xpQueue';
import { warn } from '../utils/warn';
import { asProvider } from './accountMachine';
import { useAccountMachine } from './useAccountMachine';

const RESET_ON_CLOSE = new Set(['signIn', 'create', 'forgot', 'inbox']);
const AccountContext = createContext(null);

// Null while accounts are not released.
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
  const [appleAvailable, setAppleAvailable] = useState(false);
  const { view, dispatch } = useAccountMachine(connector.account, null);
  const recovering = useRef(false);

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
      dispatch(event);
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

  const account = {
    identity,
    open() {
      // An account can be deleted after the window closed. The learner still has to see it.
      if (view.kind !== 'accountDeleted') dispatch({ type: 'opened', identity: asAccountIdentity(identity) });
      setVisible(true);
    },
    window: {
      visible,
      view,
      dispatch,
      appleAvailable,
      onClose() {
        setVisible(false);
        if (recovering.current) {
          recovering.current = false;
          connector.getIdentity().then(setIdentity).catch(warn('Identity could not load'));
        }
        if (RESET_ON_CLOSE.has(view.kind)) dispatch({ type: 'opened', identity: null });
      }
    }
  };
  return <AccountContext.Provider value={account}>{children}</AccountContext.Provider>;
}

// Sits above the screens, so the app has one Supabase client and answers each account link once.
export function AccountProvider({ children }) {
  return ACCOUNTS_RELEASED ? <ReleasedAccount>{children}</ReleasedAccount> : children;
}
