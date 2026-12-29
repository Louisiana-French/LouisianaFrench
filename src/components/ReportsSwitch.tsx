import { useState } from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';

import { getReportsChoice, setReportsChoice } from '../reporting/reporting';

export const REPORTS_SWITCH = {
  label: 'Share app health reports',
  on: 'The app sends reports about errors and whether its steps worked.',
  off: 'When this is off, nothing is sent.',
  failed: 'That could not be saved. Try again.'
}; // TBD-copy

// The learner's standing answer on app health reports. A no shows at once, also when it can't be saved.
export default function ReportsSwitch({ accentColor }: { accentColor: string }) {
  const [on, setOn] = useState(getReportsChoice() === 'yes');
  const [failed, setFailed] = useState(false);

  async function change(next: boolean) {
    setOn(next);
    setFailed(false);
    try {
      await setReportsChoice(next ? 'yes' : 'no');
    } catch {
      setFailed(true);
      if (next) setOn(false);
    }
  }

  return (
    <View style={styles.box}>
      <View style={styles.row}>
        <Text style={styles.label}>{REPORTS_SWITCH.label}</Text>
        <Switch
          testID="reports-switch"
          accessibilityLabel={REPORTS_SWITCH.label}
          value={on}
          onValueChange={(next) => void change(next)}
          trackColor={{ true: accentColor, false: '#9FB3C8' }}
        />
      </View>
      <Text style={styles.note}>{on ? REPORTS_SWITCH.on : REPORTS_SWITCH.off}</Text>
      {failed ? <Text accessibilityRole="alert" style={styles.failed}>{REPORTS_SWITCH.failed}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { marginBottom: 20, padding: 14, borderRadius: 14, borderWidth: 1, borderColor: '#BCCCDC', backgroundColor: '#F0F4F8' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { flex: 1, paddingRight: 12, color: '#102A43', fontSize: 16, fontWeight: '900' },
  note: { marginTop: 8, color: '#486581', fontSize: 14, lineHeight: 20, fontWeight: '600' },
  failed: { marginTop: 8, color: '#B91C1C', fontSize: 14, lineHeight: 20, fontWeight: '700' }
});
