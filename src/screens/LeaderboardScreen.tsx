import { Feather } from '@expo/vector-icons';
import { useIsFocused } from '@react-navigation/native';
import { LinearGradient } from 'expo-linear-gradient';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAccount } from '../account/AccountProvider';
import { PrimaryButton } from '../components/account/formControls';
import BugReportButton from '../components/BugReportButton';
import { BoardLegend, BoardRows } from '../leaderboard/BoardRows';
import { resetText, weekDates } from '../leaderboard/boardText';
import type { Language } from '../leaderboard/leaderboardRpc';
import { useLeaderboard } from '../leaderboard/useLeaderboard';
import { YourWeek } from '../leaderboard/YourPlace';
import { themeFor } from '../theme/languageTheme';
import { getNow } from '../utils/clock';
import { getHomeProjection } from '../utils/homeProjection';
import { warn } from '../utils/warn';

type Props = {
  route: { params: { language: Language } };
  navigation: {
    popTo(screen: 'Home', params: { language: Language }): void;
    navigate(screen: 'Lesson', params: { language: Language; lessonId: string }): void;
  };
};

// The header does not scroll, so at the largest type it would leave no room for the board.
const HEADER_SCALE = 1.5;

function ResetPill({ endsAt }: { endsAt: string }) {
  const [now, setNow] = useState(getNow);
  useEffect(() => {
    const minute = setInterval(() => setNow(getNow()), 60 * 1000);
    return () => clearInterval(minute);
  }, []);
  return (
    <View style={styles.pill} testID="leaderboard-reset-pill">
      <Feather accessible={false} color="#FFFFFF" name="clock" size={14} />
      <Text maxFontSizeMultiplier={HEADER_SCALE} style={styles.pillText}>{resetText(endsAt, now)}</Text>
    </View>
  );
}

// The Lesson that Home would continue with. Null when the Catalog is complete.
function useNextLesson(language: Language, focused: boolean) {
  const [lessonId, setLessonId] = useState<string | null>(null);
  useEffect(() => {
    if (!focused) return undefined;
    let live = true;
    getHomeProjection(language).then(({ currentUnit }) => { if (live) setLessonId(currentUnit?.nextLesson.id ?? null); })
      .catch(warn('The next Lesson could not load'));
    return () => { live = false; };
  }, [language, focused]);
  return lessonId;
}

type Account = NonNullable<ReturnType<typeof useAccount>>;

export default function LeaderboardScreen(props: Props) {
  const account = useAccount();
  return account ? <Leaderboard {...props} account={account} /> : null;
}

function Leaderboard({ route, navigation, account }: Props & { account: Account }) {
  const { language } = route.params;
  const theme = themeFor(language);
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const { identity, leaderboard } = account;
  const { board, failed, refreshing, reload, refresh } = useLeaderboard(leaderboard, language, `${identity?.id} ${identity?.username}`);
  const lessonId = useNextLesson(language, focused);
  const username = identity?.username ?? null;
  // Right after the app starts, the board can know the learner before the app does.
  const me = board && (board.me.state === 'guest') === !identity ? board.me : undefined;
  const placed = me?.state === 'ranked' || me?.state === 'no_xp';

  return (
    <View style={styles.screen} testID="leaderboard-screen">
      <StatusBar style={focused ? 'light' : 'dark'} />
      <LinearGradient colors={theme.field} style={[styles.header, { paddingTop: insets.top + 16 }]}>
        <View style={styles.headerRow}>
          <Pressable
            accessibilityLabel="Back to Home" accessibilityRole="button" onPress={() => navigation.popTo('Home', { language })}
            style={styles.home} testID="leaderboard-home"
          >
            <Feather accessible={false} color="#FFFFFF" name="home" size={20} />
            <Text maxFontSizeMultiplier={HEADER_SCALE} style={styles.homeText}>Home</Text>
          </Pressable>
          <Image accessibilityLabel={`${theme.name} flag`} accessible source={theme.flag} style={styles.flag} />
        </View>
        <View>
          <Text accessibilityRole="header" maxFontSizeMultiplier={HEADER_SCALE} style={styles.title}>Weekly Leaderboard</Text>
          <Text maxFontSizeMultiplier={HEADER_SCALE} style={[styles.subtitle, { color: theme.subtitle }]} testID="leaderboard-week">
            {board ? `${theme.name} · ${weekDates(board.weekStart)}` : theme.name}
          </Text>
        </View>
        {board ? <ResetPill endsAt={board.endsAt} /> : null}
      </LinearGradient>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 14 }]}
        refreshControl={<RefreshControl onRefresh={() => void refresh()} refreshing={refreshing} tintColor={theme.accent} colors={[theme.accent]} />}
        testID="leaderboard-scroll"
      >
        {failed ? (
          <View accessibilityLiveRegion="polite" style={styles.card} testID="leaderboard-error">
            <Text style={styles.cardTitle}>{board ? "Couldn't update the board" : "Couldn't load the board"}</Text>
            <Text style={styles.body}>Check your connection, then try again. Your XP is saved on this phone.</Text>
            <PrimaryButton accentColor={theme.accent} label="Try again" onPress={() => void reload()} testID="leaderboard-retry" />
          </View>
        ) : null}
        {board && placed && username ? (
          <YourWeek board={board} me={me} onLesson={lessonId ? () => navigation.navigate('Lesson', { language, lessonId }) : null} theme={theme} username={username} />
        ) : null}
        {!board && !failed ? <ActivityIndicator accessibilityLabel="Loading the board" color={theme.accent} size="large" style={styles.loading} testID="leaderboard-loading" /> : null}
        {board && !board.top.length ? (
          <View style={styles.card} testID="leaderboard-empty">
            <Text style={styles.cardTitle}>{"No one's on the board yet"}</Text>
            <Text style={styles.body}>A new week starts every Monday. The first XP of the week opens the board.</Text>
          </View>
        ) : null}
        {board?.top.length ? <><BoardRows board={board} theme={theme} /><BoardLegend theme={theme} /></> : null}
        {board?.top.length ? (
          <View style={styles.report} testID="leaderboard-report">
            <Text style={[styles.body, styles.reportText]}>See a username that does not belong here? Tell us.</Text>
            <BugReportButton accentColor={theme.accentText} appearance="text" language={language} screenName="Leaderboard" />
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: '#F4F7FB', flex: 1 },
  header: { gap: 14, paddingBottom: 20, paddingHorizontal: 20 },
  headerRow: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  home: { alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.18)', borderColor: 'rgba(255,255,255,0.3)', borderRadius: 14, borderWidth: 1, gap: 2, justifyContent: 'center', minHeight: 44, minWidth: 44, paddingHorizontal: 10, paddingVertical: 8 },
  homeText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  flag: { borderColor: '#FFFFFF', borderRadius: 4, borderWidth: 1, height: 38, width: 60 },
  title: { color: '#FFFFFF', fontSize: 22, fontWeight: '800', lineHeight: 27 },
  subtitle: { fontSize: 13, fontWeight: '600', marginTop: 4 },
  pill: { alignItems: 'center', alignSelf: 'flex-start', backgroundColor: 'rgba(255,255,255,0.18)', borderColor: 'rgba(255,255,255,0.3)', borderRadius: 999, borderWidth: 1, flexDirection: 'row', gap: 6, paddingHorizontal: 12, paddingVertical: 6 },
  pillText: { color: '#FFFFFF', flexShrink: 1, fontSize: 12, fontWeight: '700' },
  content: { alignSelf: 'center', gap: 12, maxWidth: 600, padding: 14, width: '100%' },
  loading: { marginVertical: 48 },
  report: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between', paddingHorizontal: 4 },
  reportText: { flexShrink: 1 },
  card: { backgroundColor: '#FFFFFF', borderColor: '#E2E8F0', borderRadius: 18, borderWidth: 1, gap: 10, padding: 18 },
  cardTitle: { color: '#102A43', fontSize: 18, fontWeight: '900' },
  body: { color: '#475569', fontSize: 13, fontWeight: '600', lineHeight: 18 }
});
