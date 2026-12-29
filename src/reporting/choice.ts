import AsyncStorage from '@react-native-async-storage/async-storage';

export type ReportsChoice = 'yes' | 'no';

const KEY = 'lf_reports_choice';

// null: the learner has not answered yet. A value that can't be read counts as no answer, and
// no answer sends nothing.
export async function readReportsChoice(): Promise<ReportsChoice | null> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    return raw === 'yes' || raw === 'no' ? raw : null;
  } catch {
    return null;
  }
}

export async function saveReportsChoice(choice: ReportsChoice): Promise<void> {
  await AsyncStorage.setItem(KEY, choice);
}
