import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { createLeaderboard } from '../../leaderboard/leaderboardRpc';
import { DestructiveButton, LinkButton, SecondaryButton } from './formControls';

export type LeaderboardChoice = Pick<ReturnType<typeof createLeaderboard>, 'getLeaderboard' | 'setLeaderboardOptIn'>;
type Props = {
  leaderboard: LeaderboardChoice;
  accentColor: string;
  disabled: boolean;
};
type Place = 'checking' | 'unknown' | 'on' | 'off';

// TBD-copy
const PLACES: Record<Place, string> = {
  checking: 'Checking…', unknown: "Couldn't check. You may be offline.", on: 'On the board', off: 'Not on the board'
};

// Learners join from the board, and leave from here. One choice covers both Languages.
export function LeaderboardRow({ leaderboard, accentColor, disabled }: Props) {
  const [place, setPlace] = useState<Place>('checking');
  const [leaving, setLeaving] = useState<'no' | 'asked' | 'waiting' | 'failed'>('no');
  const shown = useRef(true);

  const check = useCallback(async () => {
    setPlace('checking');
    const result = await leaderboard.getLeaderboard({ language: 'cajun' });
    if (!shown.current) return;
    if (!result.ok) return setPlace('unknown');
    const { state } = result.board.me;
    setPlace(state === 'ranked' || state === 'no_xp' ? 'on' : 'off');
  }, [leaderboard]);
  useEffect(() => {
    shown.current = true;
    void check();
    return () => { shown.current = false; };
  }, [check]);

  async function leave() {
    setLeaving('waiting');
    const result = await leaderboard.setLeaderboardOptIn(false);
    if (!shown.current) return;
    if (!result.ok) return setLeaving('failed');
    setLeaving('no');
    setPlace('off');
  }

  return (
    <View style={styles.box} testID="account-leaderboard-row">
      <View style={styles.line}>
        <View style={styles.words}>
          <Text style={styles.title}>Weekly leaderboard</Text>
          <Text accessibilityLiveRegion="polite" style={styles.body} testID="account-leaderboard-state">{PLACES[place]}</Text>
        </View>
        {place === 'on' && leaving === 'no' ? (
          <LinkButton accentColor={accentColor} accessibilityLabel="Leave the leaderboard" disabled={disabled} label="Leave" onPress={() => setLeaving('asked')} testID="account-leaderboard-leave" />
        ) : null}
        {place === 'unknown' ? (
          <LinkButton accentColor={accentColor} disabled={disabled} label="Try again" onPress={() => void check()} testID="account-leaderboard-retry" />
        ) : null}
      </View>
      {leaving === 'no' ? null : (
        <View style={styles.confirm} testID="leaderboard-leave">
          <Text accessibilityRole="header" style={styles.title}>Leave the leaderboard?</Text>
          <Text style={styles.body}>This takes you off both Language boards. Your username, your XP and your past badges stay. You can join again from the board.</Text>
          {leaving === 'failed' ? <Text accessibilityLiveRegion="assertive" accessibilityRole="alert" style={styles.error} testID="leaderboard-leave-error">{"That didn't go through, so you're still on the board. Try again."}</Text> : null}
          <SecondaryButton accentColor={accentColor} disabled={leaving === 'waiting'} label="Stay on the board" onPress={() => setLeaving('no')} testID="leaderboard-leave-cancel" />
          <View style={styles.outline}>
            <DestructiveButton accentColor={accentColor} disabled={disabled} icon="log-out" label="Leave the leaderboard" loading={leaving === 'waiting'} onPress={() => void leave()} testID="leaderboard-leave-confirm" />
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderColor: '#E2E8F0', borderRadius: 16, borderWidth: 1, gap: 10, paddingHorizontal: 14, paddingVertical: 8 },
  line: { alignItems: 'center', flexDirection: 'row', gap: 8, justifyContent: 'space-between', minHeight: 44 },
  words: { flexShrink: 1, gap: 2 },
  title: { color: '#102A43', fontSize: 15, fontWeight: '800' },
  body: { color: '#475569', fontSize: 13, fontWeight: '600' },
  confirm: { borderTopColor: '#E2E8F0', borderTopWidth: 1, gap: 10, paddingBottom: 6, paddingTop: 12 },
  outline: { borderColor: '#B91C1C', borderRadius: 12, borderWidth: 1 },
  error: { color: '#B91C1C', fontSize: 13, fontWeight: '700' }
});
