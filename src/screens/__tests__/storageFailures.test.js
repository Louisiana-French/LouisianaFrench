import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, screen } from '@testing-library/react-native';
import { renderApp } from '../../test/renderApp';
import { setupAppTests } from '../../test/setupAppTest';
import * as storage from '../../utils/storage';

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));

jest.mock('../../data/lessonLoader', () =>
  require('../../test/fixtures/catalog/activities').fixtureCatalog
);

setupAppTests();

const failure = new Error('storage unavailable');
let warned;

beforeEach(() => {
  warned = jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('screens when storage fails', () => {
  it.each(['getItem', 'setItem'])('leaves the loading screen when %s fails', async (method) => {
    jest.spyOn(AsyncStorage, method).mockRejectedValue(failure);

    renderApp({ initialRouteName: 'Loading' });
    await act(async () => {
      jest.advanceTimersByTime(3000);
    });

    expect(await screen.findByText('Choose your language')).toBeOnTheScreen();
    expect(warned).toHaveBeenCalledWith('Card ids could not be migrated', failure);
  });

  it.each(['getReviewState', 'setLastWorkedUnit'])('opens a Lesson when %s fails', async (name) => {
    jest.spyOn(storage, name).mockRejectedValue(failure);

    renderApp({
      initialRouteName: 'Lesson',
      initialParams: { language: 'cajun', lessonId: 'fixture_cajun_u03_l01' }
    });

    expect(await screen.findByTestId('activity-scroll')).toBeOnTheScreen();
  });

  it('returns Home when the pending mistakes fail to load once', async () => {
    jest.spyOn(storage, 'getPendingMistakes').mockRejectedValueOnce(failure);

    renderApp({
      initialRouteName: 'MistakeReview',
      initialParams: { language: 'cajun', source: 'home' }
    });

    expect(await screen.findByText('Louisiana French')).toBeOnTheScreen();
    expect(warned).toHaveBeenCalledWith('Mistakes could not load', failure);
  });
});
