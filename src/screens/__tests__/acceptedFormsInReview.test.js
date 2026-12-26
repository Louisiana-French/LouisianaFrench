import { fireEvent, screen } from '@testing-library/react-native';
import { settle } from '../../test/playApp';
import { renderApp } from '../../test/renderApp';
import { setupAppTests } from '../../test/setupAppTest';
import { saveReviewState, upsertPendingMistake } from '../../utils/storage';

setupAppTests();
const GLAD = 'cajun:u03_w0017:typing:step05';

async function answerGlad(initialRouteName, initialParams) {
  renderApp({ initialRouteName, initialParams: { language: 'cajun', ...initialParams } });
  await settle();
  expect(screen.getByText("Type: 'glad'")).toBeOnTheScreen();
  fireEvent.changeText(screen.getByPlaceholderText('Type your answer'), 'contente');
  fireEvent.press(screen.getByText('Check'));
  await settle();
  expect(screen.getByText('Correct!')).toBeOnTheScreen();
  expect(screen.getByText('Also: content')).toBeOnTheScreen();
}

it('Mistake Review accepts one form, also for a mistake saved before', async () => {
  await upsertPendingMistake('cajun', GLAD, { answer: 'contente', source: 'lesson', sourceId: 'cajun_u03_l04' });
  await answerGlad('MistakeReview', { source: 'home' });
});

it('Daily Review accepts one form', async () => {
  await saveReviewState({
    [GLAD]: { repetitions: 1, interval: 1, easeFactor: 2.5, nextReviewAt: '2020-01-01T00:00:00.000Z' }
  });
  await answerGlad('DailyReview');
});
