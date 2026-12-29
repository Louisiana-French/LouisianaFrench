import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { getReportsChoice, startReporting } from '../../reporting/reporting';
import ReportsAskCard, { REPORTS_ASK } from '../ReportsAskCard';

const KEY = 'lf_reports_choice';

async function launchWith(stored: string | null) {
  await AsyncStorage.clear();
  if (stored) await AsyncStorage.setItem(KEY, stored);
  await startReporting();
}

const settle = () => new Promise<void>((resolve) => setImmediate(() => resolve()));

beforeEach(() => {
  jest.restoreAllMocks();
});

describe('ReportsAskCard', () => {
  it('asks when no answer is stored, with two buttons', async () => {
    await launchWith(null);
    render(<ReportsAskCard accentColor="#2771CB" />);

    expect(await screen.findByText(REPORTS_ASK.title)).toBeOnTheScreen();
    expect(screen.getByTestId('reports-ask-yes')).toBeOnTheScreen();
    expect(screen.getByTestId('reports-ask-no')).toBeOnTheScreen();
    expect(await AsyncStorage.getItem(KEY)).toBeNull();
  });

  it.each(['yes', 'no'])('does not ask after a stored %s', async (stored) => {
    await launchWith(stored);
    render(<ReportsAskCard accentColor="#2771CB" />);
    await settle();

    expect(screen.queryByTestId('reports-ask')).toBeNull();
  });

  it.each(['yes', 'no'] as const)('saves a %s and closes', async (answer) => {
    await launchWith(null);
    render(<ReportsAskCard accentColor="#2771CB" />);

    fireEvent.press(await screen.findByTestId(`reports-ask-${answer}`));

    await waitFor(async () => expect(await AsyncStorage.getItem(KEY)).toBe(answer));
    await waitFor(() => expect(screen.queryByTestId('reports-ask')).toBeNull());
    expect(getReportsChoice()).toBe(answer);
  });

  it('stays open and says so when a yes cannot be saved', async () => {
    await launchWith(null);
    render(<ReportsAskCard accentColor="#2771CB" />);
    const yes = await screen.findByTestId('reports-ask-yes');
    jest.spyOn(AsyncStorage, 'setItem').mockRejectedValueOnce(new Error('disk'));

    fireEvent.press(yes);

    expect(await screen.findByText(REPORTS_ASK.failed)).toBeOnTheScreen();
    expect(getReportsChoice()).not.toBe('yes');
  });

  it('closes with reports off when a no cannot be saved', async () => {
    await launchWith(null);
    render(<ReportsAskCard accentColor="#2771CB" />);
    const no = await screen.findByTestId('reports-ask-no');
    jest.spyOn(AsyncStorage, 'setItem').mockRejectedValueOnce(new Error('disk'));

    fireEvent.press(no);

    await waitFor(async () => {
      await settle();
      expect(screen.queryByTestId('reports-ask')).toBeNull();
    });
    expect(getReportsChoice()).toBe('no');
  });
});
