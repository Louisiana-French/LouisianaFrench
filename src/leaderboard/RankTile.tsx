import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useCallback, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { firstOf } from '../account/accountConnector';
import { SecondaryButton } from '../components/account/formControls';
import { themeFor } from '../theme/languageTheme';
import { ordinal, xpText } from './boardText';
import { replaceLastRank } from './lastRank';
import type { BoardMe, Language, LeaderboardResult } from './leaderboardRpc';
import { lastXpSent } from './xpQueue';

// A tile that comes later would move the button under the learner's finger.
const LIMIT_MS = 3000;

type Props = { language: Language; learnerId: string; leaderboard: { getLeaderboard(query: { language: Language }): Promise<LeaderboardResult> } };
type Words = { title: string; body: string | null; label: string; join: boolean };

// TBD-copy
function wordsFor(me: BoardMe, last: number | null, board: string): Words | null {
  if (me.state === 'not_joined') return { title: 'Join the leaderboard to see your weekly rank', body: null, label: 'Join', join: true };
  if (me.state === 'no_username') return { title: 'Set a username to appear on the leaderboard', body: null, label: 'Set a username', join: true };
  if (me.state !== 'ranked') return null;
  const xp = `${xpText(me.xp)} XP`;
  const up = last === null ? 0 : last - me.rank;
  if (up > 0) return { title: `Up ${up} ${up === 1 ? 'place' : 'places'} this week`, body: `Now ${ordinal(me.rank)} on the ${board} board · ${xp}`, label: 'Board', join: false };
  return { title: `${last === me.rank ? 'Still' : 'Now'} ${ordinal(me.rank)} this week`, body: `${board} board · ${xp}`, label: 'Board', join: false };
}

// Shows up when the board has answered with the XP just earned. Until then, and when it can't, there is no tile.
export function RankTile({ language, learnerId, leaderboard }: Props) {
  const theme = themeFor(language);
  const navigation = useNavigation<{ navigate(screen: 'Leaderboard', params: { language: Language; join?: true }): void }>();
  const [words, setWords] = useState<Words | null>(null);

  // A learner who comes back from the board may have joined. A rank stays as it was told.
  const told = useRef(false);
  useFocusEffect(useCallback(() => {
    if (told.current) return undefined;
    let live = true;
    async function read() {
      if (!(await lastXpSent())) return null;
      const result = await leaderboard.getLeaderboard({ language });
      return live && result.ok ? result.board : null;
    }
    async function show() {
      const board = await firstOf(read(), LIMIT_MS);
      if (!live || !board || board === 'timeout') return;
      const last = await replaceLastRank(learnerId, board);
      if (!live) return;
      const next = wordsFor(board.me, last, theme.name);
      told.current = next?.join === false;
      setWords(next);
    }
    void show();
    return () => { live = false; };
  }, [language, learnerId, leaderboard, theme.name]));

  if (!words) return null;
  return (
    <View accessibilityLiveRegion="polite" style={[styles.tile, { backgroundColor: theme.accentTint }]} testID="complete-rank-tile">
      <View style={styles.words}>
        <Text style={[styles.title, { color: theme.accentText }]}>{words.title}</Text>
        {words.body ? <Text style={styles.body}>{words.body}</Text> : null}
      </View>
      <SecondaryButton
        accentColor={theme.accent} label={words.label} testID="complete-rank-board"
        onPress={() => navigation.navigate('Leaderboard', words.join ? { language, join: true } : { language })}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  tile: { alignItems: 'center', borderRadius: 18, flexDirection: 'row', flexWrap: 'wrap', gap: 10, justifyContent: 'space-between', marginTop: 18, padding: 14, width: '100%' },
  words: { flexBasis: 150, flexGrow: 1, flexShrink: 1, gap: 2 },
  title: { fontSize: 15, fontWeight: '900' },
  body: { color: '#475569', fontSize: 13, fontWeight: '600' }
});
