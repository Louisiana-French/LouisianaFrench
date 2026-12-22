import * as AgeRange from 'expo-age-range';
import { Platform } from 'react-native';

// 'unverified': Play says the user must finish age verification in the Play Store.
export type AgeGroup = 'under13' | 'teen' | 'adult' | 'unknown' | 'unverified';

type AgeBounds = { lowerBound: number | null; upperBound: number | null };

export type AgeRangeSource = {
  os: string;
  requestAgeSignalsAccessAsync: () => Promise<string | null>;
  isEligibleForAgeFeaturesAsync: () => Promise<boolean | null>;
  requestAgeRangeAsync: (gates: { threshold1: number; threshold2?: number; threshold3?: number }) => Promise<AgeBounds>;
};

const platformSource: AgeRangeSource = {
  os: Platform.OS,
  requestAgeSignalsAccessAsync: AgeRange.requestAgeSignalsAccessAsync,
  isEligibleForAgeFeaturesAsync: AgeRange.isEligibleForAgeFeaturesAsync,
  requestAgeRangeAsync: AgeRange.requestAgeRangeAsync
};

// Apple needs each range to span at least two years: under 13, 13-15, 16-17, 18+.
const AGE_GATES = { threshold1: 13, threshold2: 16, threshold3: 18 };

export function ageGroupFromRange({ lowerBound, upperBound }: AgeBounds): AgeGroup {
  if (typeof lowerBound === 'number') {
    if (lowerBound >= 18) return 'adult';
    if (lowerBound >= 13) return 'teen';
    return 'under13';
  }
  // Apple leaves the lower bound empty below the lowest gate. In a regulated region the
  // system picks its own gates, so a learner below them may still be under 13.
  if (typeof upperBound === 'number') return 'under13';
  return 'unknown';
}

// Resolves with null when the platform call failed.
export async function requestAgeGroup(source: AgeRangeSource = platformSource): Promise<AgeGroup | null> {
  try {
    if (source.os === 'android') {
      const status = await source.requestAgeSignalsAccessAsync();
      if (status === 'VERIFICATION_REQUIRED') return 'unverified';
      if (status !== 'SHARED') return 'unknown';
    } else if (source.os === 'ios') {
      const eligible = await source.isEligibleForAgeFeaturesAsync().catch(() => null);
      if (eligible === false) return 'unknown';
    } else {
      return 'unknown';
    }
    return ageGroupFromRange(await source.requestAgeRangeAsync(AGE_GATES));
  } catch {
    return null;
  }
}
