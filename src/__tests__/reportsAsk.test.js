import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';

import { startReporting } from '../reporting/reporting';
import { renderApp } from '../test/renderApp';
import { setupAppTests } from '../test/setupAppTest';

setupAppTests();

// App.js starts reporting at launch; renderApp has no App.js, so the test does it.
describe('the card that asks about app health reports, on Home', () => {
  it('shows on a fresh install and not again after an answer', async () => {
    await startReporting();
    const first = renderApp({ initialRouteName: 'Home', initialParams: { language: 'cajun' } });

    fireEvent.press(await screen.findByTestId('reports-ask-no'));
    await waitFor(async () => expect(await AsyncStorage.getItem('lf_reports_choice')).toBe('no'));
    first.unmount();

    const startedAgain = startReporting();
    await startedAgain;
    renderApp({ initialRouteName: 'Home', initialParams: { language: 'cajun' } });
    await screen.findByTestId('home-scroll');
    await act(async () => {
      await startedAgain;
    });

    expect(screen.queryByTestId('reports-ask')).toBeNull();
  }, 20000);
});
