import AsyncStorage from '@react-native-async-storage/async-storage';

import { row } from '../identity/username';
import { warn } from '../utils/warn';
import type { Board } from './leaderboardRpc';

const KEY = 'lf_leaderboard_last_rank';

// The rank this learner saw last time in this Language and week, or null. The new rank takes its place.
export async function replaceLastRank(learnerId: string, { language, weekStart, me }: Board): Promise<number | null> {
  if (me.state !== 'ranked') return null;
  try {
    const kept = row(JSON.parse((await AsyncStorage.getItem(KEY)) ?? '{}')) ?? {};
    const last = row(kept[language]);
    await AsyncStorage.setItem(KEY, JSON.stringify({ ...kept, [language]: { learnerId, weekStart, rank: me.rank } }));
    return last?.learnerId === learnerId && last.weekStart === weekStart && typeof last.rank === 'number' ? last.rank : null;
  } catch (error) {
    warn('The last rank could not be read or kept')(error);
    return null;
  }
}
