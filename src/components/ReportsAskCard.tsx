import { useEffect, useState } from 'react';
import { Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import { getReportsChoice, reportingStarted, setReportsChoice } from '../reporting/reporting';

export const REPORTS_ASK = {
  title: 'Help us fix problems?',
  body:
    "If you say yes, the app sends reports to Sentry, a service we use: errors, your phone's model and system version, the app version, and counts of whether steps such as saving an answer or playing Audio worked. Reports don't include your name, email, answers or recordings.",
  change: 'You can change this any time: tap the pelican on Home, then About Us, then Privacy.',
  yes: 'Share reports',
  no: 'No thanks',
  failed: 'That could not be saved. Try again.'
}; // TBD-copy

// Asks once whether the app may send app health reports. It shows only while no answer is stored.
// Closing it with the system back button stores nothing, so nothing is sent and it asks again at
// the next launch.
export default function ReportsAskCard({ accentColor }: { accentColor: string }) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let mounted = true;
    void reportingStarted().then(() => {
      if (mounted && getReportsChoice() === null) setOpen(true);
    });
    return () => {
      mounted = false;
    };
  }, []);

  async function answer(choice: 'yes' | 'no') {
    setSaving(true);
    setFailed(false);
    try {
      await setReportsChoice(choice);
      setOpen(false);
    } catch {
      // A no that can't be saved still sends nothing; the card asks again at the next launch.
      if (choice === 'no') setOpen(false);
      else setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  if (!open) return null;

  const button = [styles.button, { borderColor: accentColor }];
  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => setOpen(false)}>
      <View style={styles.overlay}>
        <View testID="reports-ask" accessibilityViewIsModal style={styles.card}>
          {/* Large system text can make the words taller than the screen: they scroll, the buttons stay. */}
          <ScrollView testID="reports-ask-scroll" style={styles.words}>
            <Text accessibilityRole="header" style={styles.title}>{REPORTS_ASK.title}</Text>
            <Text style={styles.body}>{REPORTS_ASK.body}</Text>
            <Text style={styles.body}>{REPORTS_ASK.change}</Text>
          </ScrollView>
          {failed ? (
            <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.failed}>
              {REPORTS_ASK.failed}
            </Text>
          ) : null}
          <TouchableOpacity
            testID="reports-ask-yes"
            accessibilityRole="button"
            disabled={saving}
            style={button}
            onPress={() => void answer('yes')}
          >
            <Text style={[styles.buttonText, { color: accentColor }]}>{REPORTS_ASK.yes}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            testID="reports-ask-no"
            accessibilityRole="button"
            disabled={saving}
            style={button}
            onPress={() => void answer('no')}
          >
            <Text style={[styles.buttonText, { color: accentColor }]}>{REPORTS_ASK.no}</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'center', padding: 24, backgroundColor: 'rgba(16, 42, 67, 0.6)' },
  card: { maxHeight: '100%', padding: 20, borderRadius: 18, backgroundColor: '#FFFFFF' },
  words: { flexGrow: 0, flexShrink: 1 },
  title: { marginBottom: 10, color: '#102A43', fontSize: 20, fontWeight: '900' },
  body: { marginBottom: 10, color: '#486581', fontSize: 15, lineHeight: 22, fontWeight: '600' },
  failed: { marginBottom: 10, color: '#B91C1C', fontSize: 14, lineHeight: 20, fontWeight: '700' },
  button: { marginTop: 10, minHeight: 48, justifyContent: 'center', alignItems: 'center', borderRadius: 14, borderWidth: 2, backgroundColor: '#FFFFFF' },
  buttonText: { fontSize: 16, fontWeight: '900' }
});
