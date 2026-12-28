import { fireEvent, screen, within } from '@testing-library/react-native';
import { answer, failWrites, openHome, openLesson, saved, settle } from '../../test/playApp';
import { renderApp } from '../../test/renderApp';
import { setupAppTests } from '../../test/setupAppTest';
import { isPrefaceRead } from '../../utils/storage';

setupAppTests();
const LESSON = 'cajun_u01_l01';
const shown = () => within(screen.getAllByTestId('activity-scroll').at(-1));

let warned;
let writes;
beforeEach(() => {
  warned = jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  writes?.restore();
  writes = undefined;
  jest.restoreAllMocks();
});

it('a New word card can be continued again after its save fails', async () => {
  const { navigationRef } = await openHome();
  await openLesson(navigationRef, 'cajun', LESSON);
  writes = failWrites('lf_review_state');

  fireEvent.press(shown().getByText('Continue'));
  await settle();
  expect(writes.failed()).toBe(1);
  expect(warned).toHaveBeenCalledWith('New word could not be saved', expect.any(Error));
  expect(shown().getByText('New word')).toBeOnTheScreen();
  expect(shown().getByText('Continue')).toBeEnabled();

  fireEvent.press(shown().getByText('Continue'));
  await settle();
  expect(shown().queryByText('New word')).toBeNull();
  expect((await saved('cajun', LESSON)).cardsScheduled).toBe(1);
});

it('a question can be continued again after the same failure', async () => {
  const { navigationRef } = await openHome();
  const lesson = await openLesson(navigationRef, 'cajun', LESSON);
  await answer(lesson.activities[0]);
  writes = failWrites('lf_review_state');

  await answer(lesson.activities[1]);
  expect(writes.failed()).toBe(1);
  fireEvent.press(shown().getByText('Next Question'));
  await settle();
  expect(shown().queryByText('Next Question')).toBeNull();
});

it('"Start lesson" starts the Lesson when the Unit note cannot be marked as read', async () => {
  writes = failWrites('lf_preface_read');
  renderApp({ initialRouteName: 'Lesson', initialParams: { language: 'cajun', lessonId: 'cajun_u06_l01' } });
  await settle();
  expect(screen.getByText('A note before you begin')).toBeOnTheScreen();

  fireEvent.press(screen.getByText('Start lesson'));
  await settle();
  expect(writes.failed()).toBe(1);
  expect(screen.queryByText('A note before you begin')).toBeNull();
  expect(shown().getByText('New word')).toBeOnTheScreen();
  expect(await isPrefaceRead('cajun:u06')).toBe(false);
});
