import { Feather } from '@expo/vector-icons';
import { StyleSheet, Text, View } from 'react-native';

import { LinkButton, PrimaryButton } from '../components/account/formControls';
import type { LanguageTheme } from '../theme/languageTheme';
import { ordinal, xpText } from './boardText';
import type { Board, BoardMe } from './leaderboardRpc';

// The Active week badge, as in the server's `activeWeek`.
const ACTIVE_WEEK_XP = 500;

type Ranked = Extract<BoardMe, { state: 'ranked' | 'no_xp' }>;

// TBD-copy
function nextStep(xp: number, me: Ranked) {
  const steps = [];
  if (xp < ACTIVE_WEEK_XP) steps.push(`${ACTIVE_WEEK_XP - xp} XP to go`);
  if (me.state === 'ranked' && me.gapToNext !== null && me.nextRank !== null) steps.push(`${xpText(me.gapToNext)} XP to pass ${ordinal(me.nextRank)}`);
  return steps.join(' · ');
}

function Figure({ value, label }: { value: string; label: string }) {
  return (
    <View accessible style={styles.figure}>
      <Text style={styles.value}>{value}</Text>
      <Text style={styles.faint}>{label}</Text>
    </View>
  );
}

export function YourWeek({ board, me, username, theme, onLesson }: {
  board: Board; me: Ranked; username: string; theme: LanguageTheme; onLesson: (() => void) | null;
}) {
  const xp = me.state === 'ranked' ? me.xp : 0;
  const earned = xp >= ACTIVE_WEEK_XP;
  const next = nextStep(xp, me);
  const soft = { color: theme.progressFill };
  return (
    <View style={[styles.week, { backgroundColor: theme.planField }]} testID="leaderboard-your-week">
      <View style={styles.spread}>
        <Text accessibilityRole="header" style={styles.weekTitle}>Your week</Text>
        <Text style={[styles.small, soft]}>{username}</Text>
      </View>
      <View style={styles.figures}>
        {me.state === 'ranked'
          ? <Figure label={me.tied ? `tied, of ${board.rankedCount} ranked` : `of ${board.rankedCount} ranked`} value={ordinal(me.rank)} />
          : <Figure label="not ranked yet" value="–" />}
        <Figure label="XP this week" value={`⚡ ${xpText(xp)}`} />
      </View>
      <View>
        <View style={styles.spread}>
          <Text style={[styles.small, styles.white]}>Active week badge</Text>
          <Text style={[styles.small, soft]}>{earned ? 'Active week earned' : `${xp} / ${ACTIVE_WEEK_XP} XP`}</Text>
        </View>
        <View style={styles.track}>
          <View style={[styles.fill, { backgroundColor: theme.progressFill, width: `${Math.min(100, (xp / ACTIVE_WEEK_XP) * 100)}%` }]} testID="leaderboard-active-week-bar" />
        </View>
        {next ? <Text style={styles.next}>{next}</Text> : null}
      </View>
      {onLesson ? <PrimaryButton accentColor={theme.accent} label="Continue lesson" onPress={onLesson} testID="leaderboard-lesson" /> : null}
    </View>
  );
}

type Outside = Extract<BoardMe, { state: 'guest' | 'no_username' | 'not_joined' }>;
type JoinActions = { create(): void; signIn(): void; setUsername(): void; join(): void };

// TBD-copy
function invitation(me: Outside, theme: LanguageTheme, actions: JoinActions) {
  if (me.state === 'guest') {
    return {
      testID: 'leaderboard-guest-card', title: "Join this week's board", label: 'Create account', act: actions.create,
      body: `Create a free account to appear on the ${theme.name} board. You can still look at the rankings without one.`
    };
  }
  const counts = me.xp ? ` Your ${xpText(me.xp)} XP from this week counts as soon as you do.` : '';
  return me.state === 'no_username'
    ? { testID: 'leaderboard-set-username', title: 'Set a username to appear here', label: 'Set a username', act: actions.setUsername, body: `The board shows usernames only.${counts}` }
    : { testID: 'leaderboard-not-joined', title: "You're not on the board yet", label: 'Join the leaderboard', act: actions.join, body: `Join to see your rank.${counts}` };
}

export function JoinCard({ me, theme, actions }: { me: Outside; theme: LanguageTheme; actions: JoinActions }) {
  const { testID, title, body, label, act } = invitation(me, theme, actions);
  return (
    <View style={styles.card} testID={testID}>
      <View style={styles.titleLine}>
        <View style={[styles.medal, { backgroundColor: theme.accentTint }]}>
          <Feather accessible={false} color={theme.accentText} name="award" size={22} />
        </View>
        <Text accessibilityRole="header" style={styles.cardTitle}>{title}</Text>
      </View>
      <Text style={styles.body}>{body}</Text>
      <PrimaryButton accentColor={theme.accent} label={label} onPress={act} testID="leaderboard-join" />
      {me.state === 'guest'
        ? <LinkButton accentColor={theme.accentText} label="Already have an account? Sign in" onPress={actions.signIn} testID="leaderboard-sign-in" />
        : null}
    </View>
  );
}

const styles = StyleSheet.create({
  week: { borderRadius: 18, gap: 14, padding: 18 },
  spread: { alignItems: 'baseline', flexDirection: 'row', gap: 8, justifyContent: 'space-between' },
  weekTitle: { color: '#FFFFFF', fontSize: 18, fontWeight: '900' },
  small: { flexShrink: 1, fontSize: 12, fontWeight: '700' },
  white: { color: '#FFFFFF' },
  figures: { flexDirection: 'row', justifyContent: 'space-evenly' },
  figure: { alignItems: 'center', flexShrink: 1, gap: 2 },
  value: { color: '#FFFFFF', fontSize: 30, fontWeight: '900' },
  faint: { color: 'rgba(255,255,255,0.78)', fontSize: 12, fontWeight: '700' },
  track: { backgroundColor: 'rgba(255,255,255,0.2)', borderRadius: 999, height: 8, marginTop: 8, overflow: 'hidden' },
  fill: { borderRadius: 999, height: '100%' },
  next: { color: 'rgba(255,255,255,0.78)', fontSize: 12, fontWeight: '600', marginTop: 8 },
  card: { backgroundColor: '#FFFFFF', borderColor: '#E2E8F0', borderRadius: 18, borderWidth: 1, gap: 10, padding: 18 },
  titleLine: { alignItems: 'center', flexDirection: 'row', gap: 12 },
  medal: { alignItems: 'center', borderRadius: 999, height: 44, justifyContent: 'center', width: 44 },
  cardTitle: { color: '#102A43', flexShrink: 1, fontSize: 18, fontWeight: '900' },
  body: { color: '#475569', fontSize: 13, fontWeight: '600', lineHeight: 18 }
});
