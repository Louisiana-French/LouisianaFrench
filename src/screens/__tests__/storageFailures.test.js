import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import legacyCardIds from '../../data/legacyCardIds.json';
import { seedAsyncStorage } from '../../test/fixtures/learnerProgress/seedAsyncStorage';
import { renderApp } from '../../test/renderApp';
import { setupAppTests } from '../../test/setupAppTest';
import { getPendingMistakes, getReviewState, markPrefaceRead } from '../../utils/storage';
import * as storage from '../../utils/storage';
import MistakeReviewScreen from '../MistakeReviewScreen';

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));

// The fixture Catalog, plus the Cards that the shipped old ids were renamed to.
jest.mock('../../data/lessonLoader', () => {
  const { fixtureCatalog } = require('../../test/fixtures/catalog/activities');
  const renamed = Object.values(require('../../data/legacyCardIds.json').cajun)
    .flatMap((copies) => Object.values(copies).map((cardId) => ({ cardId })));
  return {
    ...fixtureCatalog,
    getAllActivities: (language) => [...fixtureCatalog.getAllActivities(language), ...renamed]
  };
});

setupAppTests();

const failure = new Error('storage unavailable');
// The mock's getItem and setItem call these two.
const working = {
  multiGet: AsyncStorage.multiGet.getMockImplementation(),
  multiSet: AsyncStorage.multiSet.getMockImplementation()
};
const breakStorage = (method) =>
  AsyncStorage[method].mockImplementation(() => Promise.reject(failure));
const repairStorage = () => {
  for (const [method, call] of Object.entries(working)) AsyncStorage[method].mockImplementation(call);
};

let warned;
beforeEach(() => {
  warned = jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  repairStorage();
  jest.restoreAllMocks();
});

async function launch() {
  renderApp({ initialRouteName: 'Loading' });
  await act(async () => {
    await jest.advanceTimersByTimeAsync(3000);
  });
}

describe('the app when storage fails', () => {
  it('opens and asks for the Language when nothing can be read', async () => {
    breakStorage('multiGet');
    await launch();
    expect(await screen.findByText('Choose your language')).toBeOnTheScreen();
  });

  it('asks for the Language when only the saved one cannot be read', async () => {
    await storage.setDefaultLanguage('kreole');
    await storage.markLanguageSelected();
    jest.spyOn(storage, 'getDefaultLanguage').mockRejectedValueOnce(failure);
    await launch();
    expect(await screen.findByText('Choose your language')).toBeOnTheScreen();
  });

  it('shows saved progress when an old Card record cannot be removed', async () => {
    await storage.setDefaultLanguage('cajun');
    await storage.markLanguageSelected();
    await seedAsyncStorage({
      profileMigrated: true,
      dailyReviewMigrated: true,
      lessonProgress: { 'cajun:fixture_cajun_u01_l01': { completed: true, completedAt: '2026-01-01T12:00:00.000Z' } },
      profileCajun: { username: 'Player', xp: 372, streak: 0, lastStudyDate: '2026-01-01T12:00:00.000Z' },
      reviewState: { 'cajun:gone:typing:step01': { repetitions: 1, interval: 1, easeFactor: 2.5, nextReviewAt: '2026-01-01T12:00:00.000Z', lapses: 0 } }
    });
    breakStorage('multiSet');
    await launch();
    expect(screen.getByTestId('home-stats')).toHaveTextContent(/⚡ 0 this week/);
    expect(await storage.getProfile('cajun')).toMatchObject({ xp: 372 });
  });

  it('lets a new learner past the Language choice when nothing can be written', async () => {
    breakStorage('multiSet');
    await launch();
    fireEvent.press(await screen.findByText('Kouri-Vini'));
    expect(await screen.findByLabelText('Kouri-Vini flag')).toBeOnTheScreen();
    expect(warned).toHaveBeenCalledWith('Language could not be saved', failure);
  });

  it('switches the Language on Home when the choice cannot be saved', async () => {
    renderApp({ initialRouteName: 'Home', initialParams: { language: 'cajun' } });
    const flag = await screen.findByLabelText('Louisiana French flag');
    breakStorage('multiSet');
    await act(async () => {
      fireEvent.press(flag);
    });
    expect(await screen.findByLabelText('Kouri-Vini flag')).toBeOnTheScreen();
    expect(warned).toHaveBeenCalledWith('Language could not be saved', failure);
  });

  it.each([
    ['getReviewState', 'Due Cards could not load'],
    ['setLastWorkedUnit', 'Last Unit could not be saved']
  ])('opens a Lesson when %s fails', async (name, message) => {
    await markPrefaceRead('cajun_u03');
    jest.spyOn(storage, name).mockRejectedValue(failure);

    renderApp({
      initialRouteName: 'Lesson',
      initialParams: { language: 'cajun', lessonId: 'fixture_cajun_u01_l01' }
    });

    expect(await screen.findByTestId('activity-scroll')).toBeOnTheScreen();
    expect(warned).toHaveBeenCalledWith(message, failure);
  });
});

describe('Mistake Review when storage fails', () => {
  const open = () =>
    renderApp({
      initialRouteName: 'MistakeReview',
      initialParams: { language: 'cajun', source: 'home' }
    });

  it('goes Home when the pending mistakes cannot be read', async () => {
    jest.spyOn(storage, 'getPendingMistakes').mockRejectedValueOnce(failure);
    open();
    expect(await screen.findByText('Louisiana French')).toBeOnTheScreen();
    expect(warned).toHaveBeenCalledWith('Mistakes could not load', failure);
  });

  it('goes back to the Home it came from, and nowhere once it is closed', async () => {
    const reads = [];
    jest.spyOn(storage, 'getPendingMistakes').mockImplementation(
      () => new Promise((_, reject) => { reads.push(reject); })
    );
    const navigation = { canGoBack: () => true, goBack: jest.fn(), replace: jest.fn() };
    const route = { params: { language: 'cajun', source: 'home' } };

    const first = render(<MistakeReviewScreen navigation={navigation} route={route} />);
    await act(async () => reads[0](failure));
    expect(navigation.goBack).toHaveBeenCalledTimes(1);
    expect(navigation.replace).not.toHaveBeenCalled();
    first.unmount();

    const closed = render(<MistakeReviewScreen navigation={navigation} route={route} />);
    closed.unmount();
    await act(async () => reads[1](failure));
    expect(navigation.goBack).toHaveBeenCalledTimes(1);
  });

  it('goes on when a removed Card cannot be cleared', async () => {
    await seedAsyncStorage({ pendingMistakes: { cajun: { old: { cardId: 'old', answer: 'x' } } } });
    jest.spyOn(storage, 'removePendingMistake').mockRejectedValue(failure);
    open();
    expect(await screen.findByText('Louisiana French')).toBeOnTheScreen();
    expect(warned).toHaveBeenCalledWith('Old Card could not be removed', failure);
  });
});

describe('Cards saved under an old id', () => {
  const [oldId, copies] = Object.entries(legacyCardIds.cajun)[0];
  const [sourceId, newId] = Object.entries(copies)[0];
  const seed = () =>
    seedAsyncStorage({
      pendingMistakes: { cajun: { [oldId]: { cardId: oldId, answer: 'x', sourceId } } },
      reviewState: { [oldId]: { repetitions: 7 } }
    });

  it('are moved before anything reads them when the launch pass failed', async () => {
    await seed();
    AsyncStorage.getItem.mockRejectedValueOnce(failure);
    await launch();
    expect(warned).toHaveBeenCalledWith('Card ids could not be moved yet', failure);

    expect((await getPendingMistakes('cajun')).map((card) => card.cardId)).toEqual([newId]);
    expect(await getReviewState()).toEqual({ [newId]: { repetitions: 7 } });
  });

  it('stay as they are while they cannot be moved', async () => {
    await seed();
    breakStorage('multiSet');
    await launch();

    await expect(getReviewState()).rejects.toBe(failure);
    await expect(storage.removePendingMistake('cajun', oldId)).rejects.toBe(failure);
    repairStorage();
    expect(JSON.parse(await AsyncStorage.getItem('lf_pending_mistakes')).cajun).toHaveProperty([oldId]);
    expect((await getPendingMistakes('cajun')).map((card) => card.cardId)).toEqual([newId]);
  });
});
