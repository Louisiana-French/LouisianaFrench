import { useEffect, useRef, useState, type RefObject } from 'react';
import { Keyboard, KeyboardAvoidingView, Modal, PixelRatio, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type ScrollViewInstance, type ViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { canDismiss, type AccountEvent, type AccountView } from '../../account/accountMachine';
import { accountHeading, AccountDeletedView, CreateView, DeleteAccountView, DeleteBackLink, ForgotView, InboxView, PasswordSavedView, SetNewPasswordView, SignedInView, SignInView, UsernameSavedView, UsernameView } from './accountViews';
import type { LeaderboardChoice } from './LeaderboardRow';

type Props = {
  visible: boolean;
  view: AccountView;
  dispatch: (event: AccountEvent) => void;
  onClose: () => void;
  accentColor: string;
  appleAvailable?: boolean;
  leaderboard?: LeaderboardChoice;
};

// The header stays on screen, so at the largest type it would break words and leave no room to scroll.
const HEADER_SCALE = 1.6;
// Keeps the label of the field in view.
const labelRoom = () => 8 + 24 * PixelRatio.getFontScale();

export function AccountModal({ visible, view, dispatch, onClose, accentColor, appleAvailable = false, leaderboard }: Props) {
  const insets = useSafeAreaInsets();
  const scroll = useRef<ScrollViewInstance>(null);
  const content = useRef<ViewInstance>(null);
  useFieldAboveKeyboard(scroll, content);
  // While a learner leaves the board, the window waits to say how it went.
  const [leavingBoard, setLeavingBoard] = useState(false);
  const dismiss = canDismiss(view) && !leavingBoard;
  const heading = accountHeading(view);
  const showClose = dismiss && view.kind !== 'usernameSaved';
  function close() {
    if (!dismiss) return;
    if (view.kind === 'username') dispatch({ type: 'usernameSkipped' });
    if (view.kind === 'usernameSaved') dispatch({ type: 'opened', identity: view.identity });
    onClose();
  }

  // A tap beside the window first puts the keyboard away, so it does not throw away what was typed.
  function leave() {
    if (Keyboard.isVisible()) Keyboard.dismiss();
    else close();
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={close}>
      <View style={[styles.scrim, { paddingTop: Math.max(24, insets.top), paddingBottom: Math.max(24, insets.bottom) }]}>
        {/* A Pressable is one element for VoiceOver, which then can't reach what is inside it. So this one holds nothing. */}
        <Pressable accessible={false} focusable={false} importantForAccessibility="no" onPress={leave} style={StyleSheet.absoluteFill} testID="account-backdrop" />
        <KeyboardAvoidingView behavior="padding" pointerEvents="box-none" style={styles.room}>
          <View accessibilityViewIsModal style={styles.card} testID="account-modal">
            {showClose || heading ? (
              <View style={styles.header} testID="account-header">
                {dismiss && view.kind === 'deleteAccount' ? (
                  <DeleteBackLink onPress={() => dispatch({ type: 'deleteCancelled' })} accentColor={accentColor} />
                ) : null}
                {heading ? <Text accessibilityRole="header" maxFontSizeMultiplier={HEADER_SCALE} style={styles[heading.style]}>{heading.text}</Text> : null}
                {showClose ? (
                  <Pressable
                    accessibilityLabel="Close"
                    accessibilityRole="button"
                    onPress={close}
                    style={styles.close}
                    testID="account-close"
                  >
                    <Text maxFontSizeMultiplier={HEADER_SCALE} style={[styles.closeLabel, { color: accentColor }]}>Close</Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
            <ScrollView
              key={view.kind}
              ref={scroll}
              alwaysBounceVertical={false}
              keyboardShouldPersistTaps="handled"
              style={styles.scroll}
              testID="account-scroll"
            >
              <View ref={content}>
                {view.kind === 'signIn' ? (
                  <SignInView view={view} dispatch={dispatch} accentColor={accentColor} appleAvailable={appleAvailable} />
                ) : null}
                {view.kind === 'create' ? (
                  <CreateView view={view} dispatch={dispatch} accentColor={accentColor} appleAvailable={appleAvailable} />
                ) : null}
                {view.kind === 'forgot' ? (
                  <ForgotView view={view} dispatch={dispatch} accentColor={accentColor} />
                ) : null}
                {view.kind === 'inbox' ? <InboxView view={view} dispatch={dispatch} accentColor={accentColor} /> : null}
                {view.kind === 'setNewPassword' ? (
                  <SetNewPasswordView
                    view={view}
                    dispatch={dispatch}
                    accentColor={accentColor}
                    onLeave={() => {
                      dispatch({ type: 'signOutRequested' });
                      onClose();
                    }}
                  />
                ) : null}
                {view.kind === 'passwordSaved' ? (
                  <PasswordSavedView
                    view={view}
                    accentColor={accentColor}
                    onContinue={(identity) => {
                      dispatch({ type: 'opened', identity });
                      onClose();
                    }}
                  />
                ) : null}
                {view.kind === 'usernameSaved' ? (
                  <UsernameSavedView view={view} accentColor={accentColor} onContinue={(identity) => dispatch({ type: 'opened', identity })} />
                ) : null}
                {view.kind === 'signedIn' ? <SignedInView view={view} dispatch={dispatch} accentColor={accentColor} leaderboard={leaderboard} onLeavingBoard={setLeavingBoard} /> : null}
                {view.kind === 'deleteAccount' ? (
                  <DeleteAccountView view={view} dispatch={dispatch} accentColor={accentColor} />
                ) : null}
                {view.kind === 'accountDeleted' ? (
                  <AccountDeletedView
                    view={view}
                    accentColor={accentColor}
                    onBack={() => {
                      dispatch({ type: 'opened', identity: null });
                      onClose();
                    }}
                  />
                ) : null}
                {view.kind === 'username' ? (
                  <UsernameView view={view} dispatch={dispatch} accentColor={accentColor} />
                ) : null}
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

// The window gets shorter when the keyboard opens, and the field that opened it can end up below its edge.
function useFieldAboveKeyboard(scroll: RefObject<ScrollViewInstance | null>, content: RefObject<ViewInstance | null>) {
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', () => {
      if (!content.current) return;
      TextInput.State.currentlyFocusedInput()?.measureLayout(content.current, (_x, y) => scroll.current?.scrollTo({ y: Math.max(0, y - labelRoom()), animated: true }));
    });
    return () => shown.remove();
  }, [scroll, content]);
}

const styles = StyleSheet.create({
  scrim: {
    flex: 1,
    backgroundColor: 'rgba(16, 42, 67, 0.45)',
    paddingHorizontal: 24
  },
  room: { flex: 1, justifyContent: 'center' },
  scroll: { flexGrow: 0 },
  card: {
    alignSelf: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    maxHeight: '100%',
    maxWidth: 420,
    padding: 16,
    width: '100%'
  },
  header: { alignItems: 'center', flexDirection: 'row', gap: 8, marginBottom: 4, minHeight: 44 },
  title: { color: '#102A43', flexShrink: 1, fontSize: 20, fontWeight: '800' },
  eyebrow: { color: '#64748B', fontSize: 12, fontWeight: '800', letterSpacing: 1.2 },
  close: { justifyContent: 'center', marginLeft: 'auto', minHeight: 44, minWidth: 44 },
  closeLabel: { fontSize: 15, fontWeight: '700' }
});
