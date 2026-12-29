import AsyncStorage from '@react-native-async-storage/async-storage';
import { screen, waitFor } from '@testing-library/react-native';

import { startReporting } from '../reporting/reporting';
import { renderApp } from '../test/renderApp';
import { setupAppTests } from '../test/setupAppTest';

setupAppTests();

// The step is counted once per launch, so each screen gets its own copy of the modules.
async function open(route, params) {
  const sender = { close: jest.fn(async () => {}), count: jest.fn() };
  await AsyncStorage.setItem('lf_reports_choice', 'yes');
  await startReporting(async () => sender);
  renderApp({ initialRouteName: route, initialParams: params });
  return () => sender.count.mock.calls.map(([count]) => count).filter((count) => count.story === 'open_home');
}

describe('the step "open the app and reach Home", on the screens', () => {
  afterEach(() => startReporting());

  it('is counted as worked by Home, with its Language, once Home has loaded', async () => {
    const opened = await open('Home', { language: 'cajun' });

    await screen.findByTestId('home-scroll');

    await waitFor(() => expect(opened()).toEqual([{ story: 'open_home', outcome: 'worked', language: 'cajun' }]));
  });
});
