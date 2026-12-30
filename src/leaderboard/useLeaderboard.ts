import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { getNow } from '../utils/clock';
import type { Board, Language, LeaderboardResult } from './leaderboardRpc';

type Reader = { getLeaderboard(query: { language: Language }): Promise<LeaderboardResult> };
type Shown = { of: string; board: Board | null; failed: boolean };

// The board of one Language, read again on focus, when the app comes back, and when the week ends.
// `learner` changes when somebody signs in or out, or gets a username: the old board is then not theirs.
export function useLeaderboard(reader: Reader, language: Language, learner: string) {
  const of = `${language} ${learner}`;
  const [shown, setShown] = useState<Shown | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const mine = ++latest.current;
    const result = await reader.getLeaderboard({ language });
    if (mine !== latest.current) return;
    setShown((before) => ({
      of, failed: !result.ok, board: result.ok ? result.board : before?.of === of ? before.board : null
    }));
  }, [reader, language, of]);

  useFocusEffect(useCallback(() => {
    void load();
    const foreground = AppState.addEventListener('change', (state) => { if (state === 'active') void load(); });
    return () => {
      latest.current += 1;
      foreground.remove();
    };
  }, [load]));

  const current = shown?.of === of ? shown : null;
  const endsAt = current?.board?.endsAt;
  useEffect(() => {
    if (!endsAt) return undefined;
    // One second late, so that the server has begun the new week. A timer can't wait for longer than 24 days.
    const wait = Date.parse(endsAt) - getNow().getTime() + 1000;
    if (wait <= 0) return undefined;
    const timer = setTimeout(() => void load(), wait);
    return () => clearTimeout(timer);
  }, [endsAt, load]);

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
