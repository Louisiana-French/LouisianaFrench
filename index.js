import './src/identity/pkceCrypto';
import { registerRootComponent } from 'expo';
import { useEffect, useState } from 'react';
import { Linking, Platform, ScrollView, Text } from 'react-native';
import App from './App';
import { centralWeekStart } from './src/leaderboard/centralWeek';

// Walk builds only: a link to auth/week shows what this phone's own engine answers for BIO-82.
const CASES = [
  ['2027-03-14T07:59:59Z', '2027-03-08T06:00:00.000Z'], ['2027-03-14T08:00:00Z', '2027-03-08T06:00:00.000Z'],
  ['2027-03-15T04:59:59Z', '2027-03-08T06:00:00.000Z'], ['2027-03-15T05:00:00Z', '2027-03-15T05:00:00.000Z'],
  ['2027-11-07T06:59:59Z', '2027-11-01T05:00:00.000Z'], ['2027-11-07T07:00:00Z', '2027-11-01T05:00:00.000Z'],
  ['2027-11-08T05:59:59Z', '2027-11-01T05:00:00.000Z'], ['2027-11-08T06:00:00Z', '2027-11-08T06:00:00.000Z'],
  ['2026-12-28T05:59:59Z', '2026-12-21T06:00:00.000Z'], ['2026-12-28T06:00:00Z', '2026-12-28T06:00:00.000Z']
];
function answer(instant) {
  try { return centralWeekStart(new Date(instant)).toISOString(); } catch (error) { return `failed: ${error.message}`; }
}
function report() {
  let bad = 0;
  const lines = CASES.map(([instant, want]) => {
    const got = answer(instant);
    if (got !== want) bad += 1;
    return `${got === want ? 'ok ' : 'BAD'} ${instant}\n      week from ${got}`;
  });
  // Every hour of two years: the week must start on a Monday at 00:00 in Chicago and hold the hour.
  let hours = 0;
  const from = Date.now();
  for (let t = Date.UTC(2026, 11, 1); t < Date.UTC(2028, 11, 1); t += 3600e3) {
    const start = centralWeekStart(new Date(t)).getTime();
    hours += 1;
    if (start > t || t - start >= 7 * 86400e3 + 3600e3) bad += 1;
  }
  return [`WEEK PROOF ${bad ? 'BAD ' + bad : 'ALL OK'}`, `${Platform.OS} ${Platform.Version}, Hermes ${global.HermesInternal?.getRuntimeProperties?.()['OSS Release Version'] ?? 'no'}`,
    `phone zone ${Intl.DateTimeFormat().resolvedOptions().timeZone}`, ...lines, `${hours} hours checked in ${Date.now() - from} ms`].join('\n');
}
function Walk() {
  const [week, setWeek] = useState(null);
  useEffect(() => {
    const show = (url) => { if (url?.includes('week-proof')) setWeek(report()); };
    void Linking.getInitialURL().then(show);
    const open = Linking.addEventListener('url', ({ url }) => show(url));
    return () => open.remove();
  }, []);
  if (week) return <ScrollView style={{ flex: 1, backgroundColor: '#fff', paddingTop: 70, paddingHorizontal: 12 }}><Text testID="week-proof" style={{ fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', fontSize: 12, color: '#102A43' }}>{week}</Text></ScrollView>;
  return <App />;
}
registerRootComponent(Walk);
