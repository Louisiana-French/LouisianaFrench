import { fireEvent, render, screen } from '@testing-library/react-native';
import ActivityRenderer from '../ActivityRenderer';
import { getAllActivities } from '../../data/lessonLoader';
import { press } from '../../test/activityInteractions';

const user = { press: async (element) => fireEvent.press(element) };

const GLAD = 'cajun:u03_w0017:typing:step05';
const NERVOUS = 'cajun:u03_w0020:typing:step14';
const YOU_ALL = 'kreole:u02_w0004:typing:step13';
const OUR = 'kreole:u08_w0004:typing:step03';
const YALLS = 'kreole:u08_w0005:build:step02';

function show(cardId) {
  const language = cardId.split(':')[0];
  const activity = getAllActivities(language).find((one) => one.cardId === cardId);
  if (!activity) throw new Error(`No Card ${cardId}`);
  render(
    <ActivityRenderer
      activity={activity}
      language={language}
      onCorrect={() => {}}
      onWrong={() => {}}
      testIDPrefix="activity"
    />
  );
}

const feedback = () => ({
  verdict: ['Correct!', 'Not quite'].find((text) => screen.queryByText(text)) ?? 'no verdict',
  also: screen.queryByText(/^Also: /)?.children.join('') ?? null
});

async function typed(cardId, text) {
  show(cardId);
  fireEvent.changeText(screen.getByTestId('activity-answer'), text);
  await press(user, 'Check');
  return feedback();
}

async function built(tokens) {
  show(YALLS);
  for (const token of tokens) await press(user, token, { testID: /^activity-choice-\d+$/ });
  await press(user, 'Check');
  return feedback();
}

describe('a Word that is a list of forms', () => {
  it.each([
    [GLAD, 'content', 'Also: contente'],
    [GLAD, 'Contente', 'Also: content'],
    [GLAD, 'contente, content', null],
    [GLAD, 'content contente', null],
    [NERVOUS, 'nerveux', 'Also: nerveuse'],
    [NERVOUS, 'nerveuse', 'Also: nerveux'],
    [YOU_ALL, 'vou', 'Also: Vouzòt, Zòt'],
    [YOU_ALL, 'vouzot', 'Also: Vou, Zòt'],
    [YOU_ALL, 'Zòt / vou', 'Also: Vouzòt'],
    [OUR, 'no', 'Also: nou, nouzòt'],
    [OUR, 'nou', 'Also: Nô, nouzòt'],
    [OUR, 'nouzòt', 'Also: Nô, nou']
  ])('%s: "%s" is right and the screen names the rest', async (cardId, text, also) => {
    expect(await typed(cardId, text)).toEqual({ verdict: 'Correct!', also });
  });

  it.each([
    [GLAD, 'cont'],
    [GLAD, 'content zzz'],
    [GLAD, ','],
    [OUR, 'mo']
  ])('%s: "%s" is not right', async (cardId, text) => {
    expect(await typed(cardId, text)).toEqual({ verdict: 'Not quite', also: null });
  });

  it('takes the word chips in any order, and needs all of them', async () => {
    expect((await built(['zòt', 'vouzòt', 'vou', 'Vô'])).verdict).toBe('Correct!');
    screen.unmount();
    expect((await built(['Vô', 'vou'])).verdict).toBe('Not quite');
  });

  it('shows no other forms for a Word with one answer', async () => {
    expect(await typed('cajun:u01_w0006:typing:step02', 'ça va mal')).toEqual({ verdict: 'Correct!', also: null });
  });
});
