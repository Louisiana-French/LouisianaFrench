import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { firstOf } from '../account/accountConnector';
import { getNow } from '../utils/clock';
import type { Board, Language, LeaderboardResult } from './leaderboardRpc';
import { sendWaitingXp } from './xpQueue';

type Reader = { getLeaderboard(query: { language: Language }): Promise<LeaderboardResult> };
const ASK_AGAIN_MS = 30 * 1000;
const XP_LIMIT_MS = 3000;

type Shown = { of: string; board: Board | null; failed: boolean };

// The board of one Language, read again on focus, when the app comes back, and when the week ends.
// `learner` changes when somebody signs in or out, or gets a username: the old board is then not theirs.
export function useLeaderboard(reader: Reader, language: Language, learner: string) {
  const of = `${language} ${learner}`;
  const [shown, setShown] = useState<Shown | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const latest = useRef(0);

  const again = useRef<() => Promise<void>>(async () => {});
  const load = useCallback(async () => {
    const mine = ++latest.current;
    // XP earned without network goes up first, so that the board counts it. The board does not wait long for it.
    const sent = sendWaitingXp();
    const inTime = await firstOf(sent, XP_LIMIT_MS);
    if (mine !== latest.current) return;
    const result = await reader.getLeaderboard({ language });
    if (mine !== latest.current) return;
    setShown((before) => ({
      of, failed: !result.ok, board: result.ok ? result.board : before?.of === of ? before.board : null
    }));
    // Nobody waits for this part, so a pulled board stops turning.
    if (inTime === 'timeout') void sent.then((done) => { if (done && mine === latest.current) void again.current(); });
  }, [reader, language, of]);
  useEffect(() => { again.current = load; }, [load]);

  useFocusEffect(useCallback(() => {
    void load();
    const foreground = AppState.addEventListener('change', (state) => { if (state === 'active') void load(); });
    return () => {
      latest.current += 1;
      foreground.remove();
    };
  }, [load]));

  const current = shown?.of === of ? shown : null;
  useFocusEffect(useCallback(() => {
    if (!current?.board) return undefined;
    // One second late, so that the server has begun the new week. On a phone whose clock is ahead, the
    // old week comes back, and the board asks again every half minute.
    const wait = Math.max(Date.parse(current.board.endsAt) - getNow().getTime() + 1000, ASK_AGAIN_MS);
    const timer = setTimeout(() => void load(), wait);
    return () => clearTimeout(timer);
  }, [current, load]));

  return {
    board: current?.board ?? null,
    failed: current?.failed ?? false,
    refreshing,
    reload: load,
    async refresh() {
      setRefreshing(true);
      await load();
      setRefreshing(false);
    }
  };
}
