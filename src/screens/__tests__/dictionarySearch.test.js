import { fireEvent, screen } from '@testing-library/react-native';
import { getAllWords } from '../../data/lessonLoader';
import { settle } from '../../test/playApp';
import { renderApp } from '../../test/renderApp';
import { setupAppTests } from '../../test/setupAppTest';

setupAppTests();
const PLACEHOLDER = 'Search English, target word, or category';

async function openDictionary(language) {
  renderApp({ initialRouteName: 'Dictionary', initialParams: { language } });
  await settle();
}

async function search(query) {
  fireEvent.changeText(screen.getByPlaceholderText(PLACEHOLDER), query);
  await settle(50);
  return screen.queryAllByTestId(/^dictionary-word-/).map(({ props }) => props.testID);
}

describe('Dictionary search', () => {
  it.each([
    ['cajun', 'ca va', 'ça va'],
    ['cajun', 'CA VA', 'ça va'],
    ['cajun', "j'aime", 'j’aime'],
    ['cajun', 'jaime', 'j’aime'],
    ['cajun', "I'm", 'I’m'],
    ['kreole', 'lekol', 'lékòl'],
    ['kreole', 'maer', 'mær']
  ])('%s: "%s" finds the same Words as "%s"', async (language, plain, exact) => {
    await openDictionary(language);
    const wanted = await search(exact);
    expect(wanted.length).toBeGreaterThan(0);
    expect(await search(plain)).toEqual(wanted);
  });

  it('finds a Word with œ by the letters oe', async () => {
    const [word] = getAllWords('cajun').filter(({ target }) => target.includes('œ'));
    await openDictionary('cajun');
    expect(await search(word.target.replace('œ', 'oe'))).toContain(`dictionary-word-${word.rowId}`);
  });

  it('still finds English, categories and nothing at all', async () => {
    await openDictionary('cajun');
    expect(await search('hello')).toHaveLength(2);
    expect(await search('boudreaux')).toHaveLength(3);
    const { unit, unitTitle } = getAllWords('cajun')[0];
    const inUnit = getAllWords('cajun').filter((word) => word.unit === unit);
    expect((await search(unitTitle)).length).toBeGreaterThanOrEqual(inUnit.length);
    expect(await search('zzz')).toEqual([]);
    expect(screen.getByText('No matches found.')).toBeOnTheScreen();
  });

  // Tests have no layout. A row of Units that may grow pushes a short list down the screen.
  it('keeps the row of Units at its own height', async () => {
    await openDictionary('cajun');
    expect(screen.getByTestId('dictionary-units')).toHaveStyle({ flexGrow: 0 });
  });

  it('does not show every Word for text without plain letters', async () => {
    await openDictionary('cajun');
    const questions = getAllWords('cajun').filter((word) => `${word.english}${word.target}`.includes('?'));
    expect(await search('?')).toHaveLength(questions.length);
    expect(await search('日本')).toEqual([]);
  });

  it('keeps the keyboard from changing what is typed', async () => {
    await openDictionary('cajun');
    expect(screen.getByPlaceholderText(PLACEHOLDER).props).toMatchObject({
      autoCorrect: false,
      autoCapitalize: 'none'
    });
  });
});
