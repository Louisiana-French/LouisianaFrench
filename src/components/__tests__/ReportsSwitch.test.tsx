import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { getReportsChoice, startReporting } from '../../reporting/reporting';
import ReportsSwitch, { REPORTS_SWITCH } from '../ReportsSwitch';

const KEY = 'lf_reports_choice';

async function launchWith(stored: string | null) {
  await AsyncStorage.clear();
  if (stored) await AsyncStorage.setItem(KEY, stored);
  await startReporting();
}

beforeEach(() => {
  jest.restoreAllMocks();
});

describe('ReportsSwitch', () => {
  it('is off, and says nothing is sent, before the learner has answered', async () => {
    await launchWith(null);

    render(<ReportsSwitch accentColor="#2771CB" />);

    expect(screen.getByTestId('reports-switch')).toHaveProp('value', false);
    expect(screen.getByText(REPORTS_SWITCH.off)).toBeOnTheScreen();
  });

  it('is on after a stored yes', async () => {
    await launchWith('yes');

    render(<ReportsSwitch accentColor="#2771CB" />);

    expect(screen.getByTestId('reports-switch')).toHaveProp('value', true);
    expect(screen.getByText(REPORTS_SWITCH.on)).toBeOnTheScreen();
  });

  it('saves a yes and a no', async () => {
    await launchWith(null);
    render(<ReportsSwitch accentColor="#2771CB" />);

    fireEvent(screen.getByTestId('reports-switch'), 'valueChange', true);
    await waitFor(async () => expect(await AsyncStorage.getItem(KEY)).toBe('yes'));
    expect(screen.getByText(REPORTS_SWITCH.on)).toBeOnTheScreen();

    fireEvent(screen.getByTestId('reports-switch'), 'valueChange', false);
    await waitFor(async () => expect(await AsyncStorage.getItem(KEY)).toBe('no'));
    expect(screen.getByText(REPORTS_SWITCH.off)).toBeOnTheScreen();
    expect(getReportsChoice()).toBe('no');
  });

  it('goes back to off and says so when a yes cannot be saved', async () => {
    await launchWith(null);
    render(<ReportsSwitch accentColor="#2771CB" />);
    jest.spyOn(AsyncStorage, 'setItem').mockRejectedValueOnce(new Error('disk'));

    fireEvent(screen.getByTestId('reports-switch'), 'valueChange', true);

    expect(await screen.findByText(REPORTS_SWITCH.failed)).toBeOnTheScreen();
    expect(screen.getByTestId('reports-switch')).toHaveProp('value', false);
    expect(getReportsChoice()).not.toBe('yes');
  });

  it('stays off and says so when a no cannot be saved', async () => {
    await launchWith('yes');
    render(<ReportsSwitch accentColor="#2771CB" />);
    jest.spyOn(AsyncStorage, 'setItem').mockRejectedValueOnce(new Error('disk'));

    fireEvent(screen.getByTestId('reports-switch'), 'valueChange', false);

    expect(await screen.findByText(REPORTS_SWITCH.noNotSaved)).toBeOnTheScreen();
    expect(screen.getByTestId('reports-switch')).toHaveProp('value', false);
    expect(getReportsChoice()).toBe('no');
  });

  it('keeps quiet about an older save that fails after a newer answer saved', async () => {
    await launchWith(null);
    render(<ReportsSwitch accentColor="#2771CB" />);
    jest.spyOn(AsyncStorage, 'setItem').mockRejectedValueOnce(new Error('disk'));

    fireEvent(screen.getByTestId('reports-switch'), 'valueChange', true);
    fireEvent(screen.getByTestId('reports-switch'), 'valueChange', false);

    await waitFor(async () => expect(await AsyncStorage.getItem(KEY)).toBe('no'));
    expect(screen.queryByText(REPORTS_SWITCH.failed)).toBeNull();
    expect(screen.queryByText(REPORTS_SWITCH.noNotSaved)).toBeNull();
    expect(screen.getByTestId('reports-switch')).toHaveProp('value', false);
  });
});
