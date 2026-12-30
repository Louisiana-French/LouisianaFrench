import { Feather } from '@expo/vector-icons';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { AccessibilityInfo, BackHandler, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { LinkButton, PrimaryButton } from '../components/account/formControls';
import type { LanguageTheme } from '../theme/languageTheme';
import type { OptInResult } from './leaderboardRpc';

// TBD-copy
const FACTS = [
  { icon: 'check', text: "Shown: your username, this week's XP and badges" },
  { icon: 'lock', text: 'Never shown: your email or account details' },
  { icon: 'check', text: 'One choice for both Language boards. Leave anytime from Account.' }
] as const;

type Props = {
  username: string;
  theme: LanguageTheme;
  join(): Promise<OptInResult>;
  onJoined(): void;
  onClose(): void;
  onChangeUsername(): void;
};

// Setting a username puts nobody on the board. This is where the learner says yes.
// It is a View of the board screen, not a Modal: iOS cannot show the Account window above another Modal.
export function JoinSheet({ username, theme, join, onJoined, onClose, onChangeUsername }: Props) {
  const insets = useSafeAreaInsets();
  const [joining, setJoining] = useState(false);
  const [failed, setFailed] = useState(false);

  async function confirm() {
    setFailed(false);
    setJoining(true);
    const result = await join();
    setJoining(false);
    // Without a username or a session, the board itself says what is missing.
    if (result.ok || result.reason === 'no_username' || result.reason === 'not_signed_in') onJoined();
    else setFailed(true);
  }
  const close = () => { if (!joining) onClose(); };
  const latestClose = useRef(close);
  useEffect(() => { latestClose.current = close; });
  const title = useRef<ComponentRef<typeof Text>>(null);
  useEffect(() => {
    // react-native-web has no such event.
    if (title.current) AccessibilityInfo.sendAccessibilityEvent?.(title.current, 'focus');
    const back = BackHandler.addEventListener('hardwareBackPress', () => { latestClose.current(); return true; });
    return () => back.remove();
  }, []);

  return (
    <View accessibilityViewIsModal onAccessibilityEscape={close} style={styles.scrim}>
      <Pressable accessible={false} onPress={close} style={StyleSheet.absoluteFill} testID="leaderboard-join-backdrop" />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + 20 }]} testID="leaderboard-join-sheet">
        <ScrollView alwaysBounceVertical={false} contentContainerStyle={styles.content}>
          <Image accessible={false} resizeMode="contain" source={require('../../assets/images/mainscreen.png')} style={styles.pelican} />
          <Text accessibilityRole="header" ref={title} style={styles.title}>Join the weekly leaderboard</Text>
          <Text style={styles.lead}>
            {`Earn XP in lessons and reviews to climb the ${theme.name} board. It resets every Monday at 12:00 AM Central.`}
          </Text>
          <View style={styles.appear}>
            <Text style={styles.name}>{`You'll appear as ${username}`}</Text>
            <LinkButton accentColor={theme.accentText} accessibilityLabel="Change username" disabled={joining} label="Change" onPress={onChangeUsername} testID="leaderboard-join-change-username" />
          </View>
          <View style={styles.facts}>
            {FACTS.map(({ icon, text }) => (
              <View key={text} style={styles.fact}>
                <Feather accessible={false} color={theme.accentText} name={icon} size={16} />
                <Text style={styles.factText}>{text}</Text>
              </View>
            ))}
          </View>
          {failed ? <Text accessibilityLiveRegion="assertive" accessibilityRole="alert" style={styles.error} testID="leaderboard-join-error">{"That didn't go through. Check your connection, then try again."}</Text> : null}
          <PrimaryButton accentColor={theme.accent} label="Join leaderboard" loading={joining} onPress={() => void confirm()} testID="leaderboard-join-confirm" />
          <LinkButton accentColor="#475569" disabled={joining} label="Not now" onPress={close} testID="leaderboard-join-cancel" />
        </ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(16,42,67,0.45)', justifyContent: 'flex-end', paddingTop: 48 },
  sheet: { alignSelf: 'center', backgroundColor: '#FFFFFF', borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '100%', maxWidth: 600, width: '100%' },
  content: { gap: 14, paddingHorizontal: 20, paddingTop: 20 },
  pelican: { alignSelf: 'center', height: 92, width: 150 },
  title: { color: '#17324D', fontSize: 22, fontWeight: '900', textAlign: 'center' },
  lead: { color: '#475569', fontSize: 14, fontWeight: '600', lineHeight: 20, textAlign: 'center' },
  appear: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
  name: { color: '#102A43', flexShrink: 1, fontSize: 15, fontWeight: '800' },
  facts: { backgroundColor: '#F8FAFC', borderColor: '#E2E8F0', borderRadius: 16, borderWidth: 1, gap: 8, paddingHorizontal: 14, paddingVertical: 12 },
  fact: { flexDirection: 'row', gap: 8 },
  factText: { color: '#475569', flex: 1, fontSize: 13, fontWeight: '600' },
  error: { color: '#B91C1C', fontSize: 13, fontWeight: '700' }
});
