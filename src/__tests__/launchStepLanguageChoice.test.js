import AsyncStorage from '@react-native-async-storage/async-storage';
import { screen, waitFor } from '@testing-library/react-native';

import { startReporting } from '../reporting/reporting';
import { renderApp } from '../test/renderApp';
import { setupAppTests } from '../test/setupAppTest';

setupAppTests();

// Its own file: the step is counted once per launch, and a test file is one launch.
describe('the step "open the app and reach Home", at the Language choice', () => {
  afterEach(() => startReporting());

  it('is counted as worked, with no Language, when the Language choice is shown', async () => {
    const sender = { close: jest.fn(async () => {}), count: jest.fn() };
    await AsyncStorage.setItem('lf_reports_choice', 'yes');
    await startReporting(async () => sender);

    renderApp({ initialRouteName: 'LanguageSelect' });
    await screen.findByTestId('language-select-scroll');

    const opened = () => sender.count.mock.calls.map(([count]) => count).filter((count) => count.story === 'open_home');
    await waitFor(() => expect(opened()).toEqual([{ story: 'open_home', outcome: 'worked' }]));
  });
});
