import { Feather } from '@expo/vector-icons';
import { StyleSheet, Text, View } from 'react-native';

import type { LanguageTheme } from '../theme/languageTheme';
import { ordinal, xpText } from './boardText';
import type { Board, BoardRow } from './leaderboardRpc';

const PODIUM = {
  1: { fill: '#FDE68A', ring: '#A16207' }, 2: { fill: '#E8EDF3', ring: '#64748B' }, 3: { fill: '#F8D9BF', ring: '#B45309' }
} as const;

function ActiveWeekBadge({ theme }: { theme: LanguageTheme }) {
  return (
    <View style={[styles.activeWeek, { backgroundColor: theme.progressFill }]}>
      <Feather accessible={false} color={theme.fieldInk} name="zap" size={12} />
    </View>
  );
}

function spoken(row: BoardRow) {
  const place = row.tied ? `Tied for ${ordinal(row.rank)}` : ordinal(row.rank);
  return [place, row.isMe ? `${row.username}, you` : row.username, `${xpText(row.xp)} XP this week`, row.activeWeek && 'Active week badge']
    .filter(Boolean).join(', ');
}

function Row({ row, at, theme }: { row: BoardRow; at: number; theme: LanguageTheme }) {
  const podium = row.podium && PODIUM[row.podium];
  const circle = podium ? { backgroundColor: podium.fill, borderColor: podium.ring, borderWidth: 2 }
    : { backgroundColor: row.isMe ? theme.accent : '#F4F7FB' };
  return (
    <View
      accessible
      accessibilityLabel={spoken(row)}
      style={[styles.row, row.isMe && { backgroundColor: theme.accentTint }]}
      testID={row.isMe ? 'leaderboard-you-row' : `leaderboard-row-${row.rank}-${at}`}
    >
      <View style={[styles.circle, circle]}>
        <Text style={[styles.rank, !podium && { color: row.isMe ? '#FFFFFF' : '#475569' }]}>{row.rank}</Text>
      </View>
      <View style={styles.who}>
        <View style={styles.nameLine}>
          <Text style={styles.name}>{row.username}</Text>
          {row.activeWeek ? <ActiveWeekBadge theme={theme} /> : null}
          {row.isMe ? <Text style={[styles.you, { backgroundColor: theme.accent }]}>You</Text> : null}
        </View>
        {row.tied ? <Text style={styles.note}>{`Tied for ${ordinal(row.rank)}`}</Text> : null}
      </View>
      <Text style={styles.xp}>{xpText(row.xp)}</Text>
    </View>
  );
}

export function BoardRows({ board, theme }: { board: Board; theme: LanguageTheme }) {
  const { top, around } = board;
  const [first] = around;
  // The learner just below the top follows it directly, so a header would only break the list. When the
  // first of the five is in a tie, its rank does not tell whether others are left out before it.
  const apart = first && (first.rank > top.length + 1 || (first.tied && around[2]?.isMe));
  return (
    <View style={styles.card} testID="leaderboard-board">
      <View style={styles.head}>
        <Text accessibilityRole="header" style={styles.eyebrow}>TOP 10</Text>
        <Text style={styles.note}>XP this week</Text>
      </View>
      {top.map((row, at) => <Row key={row.username} at={at} row={row} theme={theme} />)}
      {apart ? (
        <View style={[styles.head, styles.aroundHead]} testID="leaderboard-around">
          <Text accessibilityRole="header" style={styles.eyebrow}>AROUND YOU</Text>
          <Text style={styles.note}>{`Ranks ${first.rank}–${around[around.length - 1].rank}`}</Text>
        </View>
      ) : null}
      {around.map((row, at) => <Row key={row.username} at={top.length + at} row={row} theme={theme} />)}
    </View>
  );
}

export function BoardLegend({ theme }: { theme: LanguageTheme }) {
  return (
    <View style={styles.legend} testID="leaderboard-legend">
      <View style={styles.legendLine}>
        {([1, 2, 3] as const).map((place) => (
          <View key={place} style={[styles.dot, { backgroundColor: PODIUM[place].fill, borderColor: PODIUM[place].ring }]} />
        ))}
        <Text style={styles.note}>Podium badge · places 1–3</Text>
      </View>
      <View style={styles.legendLine}>
        <ActiveWeekBadge theme={theme} />
        <Text style={styles.note}>Active week · 500+ XP</Text>
      </View>
      <Text style={styles.footnote}>
        Only XP earned since Monday counts. Learners appear once they earn XP this week. Tied learners share a rank and its badge.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: '#FFFFFF', borderColor: '#E2E8F0', borderRadius: 18, borderWidth: 1, overflow: 'hidden' },
  head: { alignItems: 'baseline', flexDirection: 'row', justifyContent: 'space-between', paddingBottom: 10, paddingHorizontal: 14, paddingTop: 14 },
  aroundHead: { backgroundColor: '#F8FAFC', borderTopColor: '#E2E8F0', borderTopWidth: 1 },
  eyebrow: { color: '#64748B', fontSize: 12, fontWeight: '800', letterSpacing: 0.48 },
  note: { color: '#64748B', fontSize: 12, fontWeight: '700' },
  row: { alignItems: 'center', borderTopColor: '#F1F5F9', borderTopWidth: 1, flexDirection: 'row', gap: 12, minHeight: 52, paddingHorizontal: 14, paddingVertical: 10 },
  circle: { alignItems: 'center', borderRadius: 999, justifyContent: 'center', minHeight: 32, minWidth: 32, paddingHorizontal: 4 },
  rank: { color: '#102A43', fontSize: 14, fontWeight: '900' },
  who: { flex: 1, gap: 2 },
  nameLine: { alignItems: 'center', columnGap: 6, flexDirection: 'row', flexWrap: 'wrap', rowGap: 2 },
  name: { color: '#102A43', flexShrink: 1, fontSize: 15, fontWeight: '800' },
  you: { borderRadius: 999, color: '#FFFFFF', fontSize: 11, fontWeight: '800', overflow: 'hidden', paddingHorizontal: 8, paddingVertical: 2 },
  xp: { color: '#102A43', fontSize: 15, fontWeight: '800' },
  activeWeek: { alignItems: 'center', borderRadius: 999, height: 20, justifyContent: 'center', width: 20 },
  legend: { gap: 8, paddingHorizontal: 4 },
  legendLine: { alignItems: 'center', flexDirection: 'row', gap: 6 },
  dot: { borderRadius: 999, borderWidth: 2, height: 14, width: 14 },
  footnote: { color: '#64748B', fontSize: 12, fontWeight: '600', lineHeight: 17 }
});
