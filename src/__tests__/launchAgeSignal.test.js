import AsyncStorage from '@react-native-async-storage/async-storage';
import { render, waitFor } from '@testing-library/react-native';

import App from '../../App';

jest.mock('expo-age-range', () => ({
  requestAgeSignalsAccessAsync: jest.fn(async () => null),
  isEligibleForAgeFeaturesAsync: jest.fn(async () => true),
  requestAgeRangeAsync: jest.fn(async () => ({ lowerBound: null, upperBound: 12 }))
}));

const AgeRange = jest.requireMock('expo-age-range');

beforeEach(async () => {
  await AsyncStorage.clear();
});

it('asks the store for the age range at launch and keeps no answer', async () => {
  render(<App />);
  await waitFor(() => expect(AgeRange.requestAgeRangeAsync).toHaveBeenCalledTimes(1));
  const keys = await AsyncStorage.getAllKeys();
  expect(keys.filter((key) => /age/i.test(key))).toEqual([]);
});
