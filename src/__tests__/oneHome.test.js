// The real screens, navigator and Catalog: every way back to Home returns to the Home that is open.
import { createNavigationContainerRef } from '@react-navigation/native';
import { act, fireEvent, screen } from '@testing-library/react-native';

import {
  answer, hardwareBack, openHome, openLesson, play, routeNames, saved, settle, textOf
} from '../test/playApp';
import { renderApp } from '../test/renderApp';
import { setupAppTests } from '../test/setupAppTest';

jest.mock('react-native/Libraries/Utilities/BackHandler', () =>
  jest.requireActual('react-native/Libraries/Utilities/BackHandler.android'));
setupAppTests();
jest.setTimeout(30000);

const press = async (testID) => {
  fireEvent.press(screen.getByTestId(testID));
  await settle();
};
const FIRST_LESSON = 'cajun_u01_l01';

describe('going Home returns to the open Home', () => {
  it.each([
    ['Dictionary', ['home-dictionary-control', 'dictionary-home-button']],
    ['the Hub', ['home-hub-control', 'advanced-home-button']],
    ['an empty Daily Review', [null, 'daily-review-home']]
  ])('from %s, more than once', async (_name, [open, home]) => {
    const { navigationRef } = await openHome();
    const [first] = navigationRef.getRootState().routes;
    for (let visit = 0; visit < 2; visit += 1) {
      if (open) await press(open);
      else {
        await act(async () => navigationRef.navigate('DailyReview', { language: 'cajun' }));
        await settle();
      }
      await press(home);
    }
    expect(navigationRef.getRootState().routes.map(({ key }) => key)).toEqual([first.key]);
    expect(await hardwareBack()).toBe('left the app');
  });

  it('from practice that was opened over the Dictionary', async () => {
    const { navigationRef } = await openHome();
    await press('home-dictionary-control');
    fireEvent.press(screen.getAllByLabelText('Practice')[0]);
    await settle();
    expect(routeNames(navigationRef)).toEqual(['Home', 'Dictionary', 'Advanced']);
    await press('advanced-home-button');
    expect(routeNames(navigationRef)).toEqual(['Home']);
  });

  it('after a Lesson, with the next Lesson ready', async () => {
    const { navigationRef } = await openHome();
    await play(await openLesson(navigationRef, 'cajun', FIRST_LESSON));
    await press('lesson-complete-home');
    expect(routeNames(navigationRef)).toEqual(['Home']);
    expect(textOf('home-current-unit')).toContain('Part 2');
    expect((await saved('cajun', FIRST_LESSON)).xp).toBe(150);
  });

  it('after the last Mistake is fixed', async () => {
    const { navigationRef } = await openHome();
    const lesson = await openLesson(navigationRef, 'cajun', FIRST_LESSON);
    const missed = lesson.activities.findIndex(({ type }) => type !== 'intro_card');
    for (const [index, activity] of lesson.activities.slice(0, missed + 1).entries()) {
      await answer(activity, { skip: index === missed });
    }
    await act(async () => navigationRef.goBack());
    await settle();
    await press('home-mistakes-control');
    expect(routeNames(navigationRef)).toEqual(['Home', 'MistakeReview']);
    await answer(lesson.activities[missed]);
    expect(routeNames(navigationRef)).toEqual(['Home']);
    expect(screen.getByTestId('home-mistakes-control')).toBeDisabled();
  });
});

it('keeps the Language that was chosen on Home', async () => {
  const { navigationRef } = await openHome({ language: 'cajun' });
  for (const title of ['Kouri-Vini', 'Louisiana French']) {
    await press('home-language-flag');
    await press('home-dictionary-control');
    await press('dictionary-home-button');
    expect(screen.getByText(title)).toBeOnTheScreen();
  }
  expect(routeNames(navigationRef)).toEqual(['Home']);
});

it('opens Home when none is open yet, and returns to it afterwards', async () => {
  const navigationRef = createNavigationContainerRef();
  renderApp({ initialRouteName: 'Loading', navigationRef });
  await settle(3500);
  expect(routeNames(navigationRef)).toEqual(['LanguageSelect']);
  fireEvent.press(screen.getByText('Kouri-Vini'));
  await settle();
  expect(routeNames(navigationRef)).toEqual(['Home']);
  await press('home-dictionary-control');
  await press('dictionary-home-button');
  expect(routeNames(navigationRef)).toEqual(['Home']);
  expect(screen.getByText('Kouri-Vini')).toBeOnTheScreen();
});

it('a screen opened without a Home under it is replaced by Home', async () => {
  const navigationRef = createNavigationContainerRef();
  renderApp({ initialRouteName: 'DailyReview', initialParams: { language: 'kreole' }, navigationRef });
  await settle();
  await press('daily-review-home');
  expect(routeNames(navigationRef)).toEqual(['Home']);
  expect(screen.getByText('Kouri-Vini')).toBeOnTheScreen();
});
