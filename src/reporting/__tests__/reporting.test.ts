import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { getReportsChoice, isReporting, setReportsChoice, startReporting, type ReportSender } from '../reporting';

const KEY = 'lf_reports_choice';

function senderSpy() {
  const sender: ReportSender = { close: jest.fn(async () => {}), count: jest.fn() };
  const load = jest.fn(async () => sender);
  return { sender, load };
}

beforeEach(async () => {
  await AsyncStorage.clear();
  await startReporting();
  jest.restoreAllMocks();
});

describe('app health reports choice', () => {
  it('loads no sender before the learner has answered', async () => {
    const { load } = senderSpy();

    expect(await startReporting(load)).toBeNull();

    expect(load).not.toHaveBeenCalled();
    expect(isReporting()).toBe(false);
  });

  it('loads no sender after a stored no', async () => {
    await AsyncStorage.setItem(KEY, 'no');
    const { load } = senderSpy();

    expect(await startReporting(load)).toBe('no');

    expect(load).not.toHaveBeenCalled();
    expect(isReporting()).toBe(false);
  });

  it('loads the sender once after a stored yes', async () => {
    await AsyncStorage.setItem(KEY, 'yes');
    const { load } = senderSpy();

    expect(await startReporting(load)).toBe('yes');

    expect(load).toHaveBeenCalledTimes(1);
    expect(isReporting()).toBe(true);
  });

  it.each(['true', '', '{"yes":1}'])('treats the stored value %j as no answer', async (raw) => {
    await AsyncStorage.setItem(KEY, raw);
    const { load } = senderSpy();

    expect(await startReporting(load)).toBeNull();

    expect(load).not.toHaveBeenCalled();
  });

  it('treats a choice that cannot be read as no answer', async () => {
    jest.spyOn(AsyncStorage, 'getItem').mockRejectedValueOnce(new Error('disk'));
    const { load } = senderSpy();

    expect(await startReporting(load)).toBeNull();

    expect(load).not.toHaveBeenCalled();
    expect(isReporting()).toBe(false);
  });

  it('starts reporting on a yes and keeps the answer for the next launch', async () => {
    const { load } = senderSpy();
    await startReporting(load);

    await setReportsChoice('yes');

    expect(isReporting()).toBe(true);
    expect(getReportsChoice()).toBe('yes');
    expect(await AsyncStorage.getItem(KEY)).toBe('yes');
  });

  it('closes the sender on a no and keeps the answer for the next launch', async () => {
    await AsyncStorage.setItem(KEY, 'yes');
    const { sender, load } = senderSpy();
    await startReporting(load);

    await setReportsChoice('no');

    expect(sender.close).toHaveBeenCalledTimes(1);
    expect(isReporting()).toBe(false);
    expect(await AsyncStorage.getItem(KEY)).toBe('no');
    expect(await startReporting(load)).toBe('no');
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('stops reporting on a no even when the answer cannot be saved', async () => {
    await AsyncStorage.setItem(KEY, 'yes');
    const { sender, load } = senderSpy();
    await startReporting(load);
    jest.spyOn(AsyncStorage, 'setItem').mockRejectedValueOnce(new Error('disk'));

    await expect(setReportsChoice('no')).rejects.toThrow('disk');

    expect(sender.close).toHaveBeenCalledTimes(1);
    expect(isReporting()).toBe(false);
  });

  it('does not start reporting on a yes that cannot be saved', async () => {
    const { load } = senderSpy();
    await startReporting(load);
    jest.spyOn(AsyncStorage, 'setItem').mockRejectedValueOnce(new Error('disk'));

    await expect(setReportsChoice('yes')).rejects.toThrow('disk');

    expect(load).not.toHaveBeenCalled();
    expect(isReporting()).toBe(false);
  });

  it('does not bring a slow sender back after a no', async () => {
    const sender: ReportSender = { close: jest.fn(async () => {}), count: jest.fn() };
    let finish: (value: ReportSender) => void = () => {};
    const load = jest.fn(() => new Promise<ReportSender>((resolve) => { finish = resolve; }));
    await startReporting(load);

    const yes = setReportsChoice('yes');
    while (load.mock.calls.length === 0) await new Promise<void>((resolve) => setImmediate(() => resolve()));
    const no = setReportsChoice('no');
    finish(sender);
    await Promise.all([yes, no]);

    expect(isReporting()).toBe(false);
    expect(sender.close).toHaveBeenCalledTimes(1);
    expect(await AsyncStorage.getItem(KEY)).toBe('no');
  });

  it('saves a no while the sender is still closing', async () => {
    await AsyncStorage.setItem(KEY, 'yes');
    const sender: ReportSender = { close: jest.fn(() => new Promise<void>(() => {})), count: jest.fn() };
    await startReporting(async () => sender);
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });

    const no = setReportsChoice('no');
    expect(isReporting()).toBe(false);
    while ((await AsyncStorage.getItem(KEY)) !== 'no') await new Promise<void>((resolve) => setImmediate(() => resolve()));
    jest.advanceTimersByTime(2000);
    await no;
    jest.useRealTimers();

    expect(await AsyncStorage.getItem(KEY)).toBe('no');
  });

  it('saves a no and starts again when closing throws', async () => {
    await AsyncStorage.setItem(KEY, 'yes');
    const sender: ReportSender = { close: jest.fn(() => { throw new Error('closed twice'); }), count: jest.fn() };
    await startReporting(async () => sender);

    await setReportsChoice('no');

    expect(await AsyncStorage.getItem(KEY)).toBe('no');
    expect(await startReporting(async () => sender)).toBe('no');
  });

  it('ends on the newest answer when a yes follows a no at once', async () => {
    const { load } = senderSpy();
    await startReporting(load);

    await Promise.all([setReportsChoice('no'), setReportsChoice('yes')]);

    expect(await AsyncStorage.getItem(KEY)).toBe('yes');
    expect(getReportsChoice()).toBe('yes');
    expect(isReporting()).toBe(true);
  });

  it('ends on the newest answer when a no follows a yes at once', async () => {
    const { sender, load } = senderSpy();
    await startReporting(load);

    await Promise.all([setReportsChoice('yes'), setReportsChoice('no')]);

    expect(await AsyncStorage.getItem(KEY)).toBe('no');
    expect(getReportsChoice()).toBe('no');
    expect(isReporting()).toBe(false);
    expect(load).not.toHaveBeenCalled();
    expect(sender.close).not.toHaveBeenCalled();
  });

  it('keeps one sender when the app starts twice', async () => {
    await AsyncStorage.setItem(KEY, 'yes');
    const first: ReportSender = { close: jest.fn(async () => {}), count: jest.fn() };
    const second: ReportSender = { close: jest.fn(async () => {}), count: jest.fn() };
    const load = jest.fn<() => Promise<ReportSender>>().mockResolvedValueOnce(first).mockResolvedValueOnce(second);

    await Promise.all([startReporting(load), startReporting(load)]);

    expect(first.close).toHaveBeenCalledTimes(1);
    expect(second.close).not.toHaveBeenCalled();
    expect(isReporting()).toBe(true);
  });

  it('keeps the app running when the sender cannot load', async () => {
    await AsyncStorage.setItem(KEY, 'yes');

    expect(await startReporting(async () => { throw new Error('no sender'); })).toBe('yes');

    expect(isReporting()).toBe(false);
  });
});
