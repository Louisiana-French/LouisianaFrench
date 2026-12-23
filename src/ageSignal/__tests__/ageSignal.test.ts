import { describe, expect, it, jest } from '@jest/globals';

import { type AgeRangeSource, ageGroupFromRange, requestAgeGroup } from '../ageSignal';

type Range = { lowerBound: number | null; upperBound: number | null };

function fakeSource(
  os: string,
  {
    status = 'SHARED',
    eligible = null,
    range = { lowerBound: 18, upperBound: null },
    fail
  }: { status?: string | null; eligible?: boolean | null | Error; range?: Range; fail?: Error } = {}
) {
  const source = {
    os,
    requestAgeSignalsAccessAsync: jest.fn(async () => status),
    isEligibleForAgeFeaturesAsync: jest.fn(async () => {
      if (eligible instanceof Error) throw eligible;
      return eligible;
    }),
    requestAgeRangeAsync: jest.fn(async (_gates: { threshold1: number; threshold2?: number; threshold3?: number }) => {
      if (fail) throw fail;
      return range;
    })
  };
  return source satisfies AgeRangeSource;
}

describe('ageGroupFromRange', () => {
  it.each([
    [{ lowerBound: 0, upperBound: 12 }, 'under13'],
    [{ lowerBound: 13, upperBound: 15 }, 'teen'],
    [{ lowerBound: 16, upperBound: 17 }, 'teen'],
    [{ lowerBound: 18, upperBound: null }, 'adult'],
    [{ lowerBound: null, upperBound: 12 }, 'under13'],
    [{ lowerBound: null, upperBound: 15 }, 'under13'],
    [{ lowerBound: null, upperBound: null }, 'unknown']
  ] as const)('maps %j to %s', (range, group) => {
    expect(ageGroupFromRange(range)).toBe(group);
  });
});

describe('requestAgeGroup on Android', () => {
  it('asks for the age range only after the learner shares age signals', async () => {
    const source = fakeSource('android', { range: { lowerBound: 0, upperBound: 12 } });
    await expect(requestAgeGroup(source)).resolves.toBe('under13');
    expect(source.requestAgeSignalsAccessAsync).toHaveBeenCalledTimes(1);
    expect(source.requestAgeRangeAsync).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['NOT_SHARED', 'unknown'],
    [null, 'unknown'],
    ['VERIFICATION_REQUIRED', 'unverified']
  ] as const)('maps status %s to %s without asking for a range', async (status, group) => {
    const source = fakeSource('android', { status });
    await expect(requestAgeGroup(source)).resolves.toBe(group);
    expect(source.requestAgeRangeAsync).not.toHaveBeenCalled();
  });

  it('reports a failed request as no answer', async () => {
    const source = fakeSource('android', { fail: new Error('Play Store unavailable') });
    await expect(requestAgeGroup(source)).resolves.toBeNull();
  });
});

describe('requestAgeGroup on iOS', () => {
  it('asks with the 13, 16 and 18 gates when the region may be regulated', async () => {
    const source = fakeSource('ios', { eligible: true, range: { lowerBound: 13, upperBound: 15 } });
    await expect(requestAgeGroup(source)).resolves.toBe('teen');
    expect(source.requestAgeRangeAsync).toHaveBeenCalledWith({ threshold1: 13, threshold2: 16, threshold3: 18 });
    expect(source.requestAgeSignalsAccessAsync).not.toHaveBeenCalled();
  });

  it('skips the prompt when Apple says age rules do not apply', async () => {
    const source = fakeSource('ios', { eligible: false });
    await expect(requestAgeGroup(source)).resolves.toBe('unknown');
    expect(source.requestAgeRangeAsync).not.toHaveBeenCalled();
  });

  it.each([null, new Error('not available')])('still asks when eligibility is %s', async (eligible) => {
    const source = fakeSource('ios', { eligible, range: { lowerBound: null, upperBound: 12 } });
    await expect(requestAgeGroup(source)).resolves.toBe('under13');
  });

  it('reports a declined or failed request as no answer', async () => {
    const source = fakeSource('ios', { eligible: true, fail: new Error('ERR_AGE_RANGE_USER_DECLINED') });
    await expect(requestAgeGroup(source)).resolves.toBeNull();
  });
});

it('asks nothing on the web', async () => {
  const source = fakeSource('web');
  await expect(requestAgeGroup(source)).resolves.toBe('unknown');
  expect(source.requestAgeRangeAsync).not.toHaveBeenCalled();
});
