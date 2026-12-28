import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, Linking } from 'react-native';
import { MAX_DESCRIPTION_LENGTH } from '../../utils/bugReport';
import BugReportFlow from '../BugReportFlow';

jest.mock('expo-constants', () => ({
  expoConfig: { extra: { bugReportEmail: 'bugs@louisianafrench.example' } }
}));

it('opens the mail app for a report with an emoji near the end of the subject', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest.spyOn(Linking, 'canOpenURL').mockResolvedValue(true);
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  render(<BugReportFlow visible onClose={() => {}} screenName="Home" language="cajun" accentColor="#2771CB" />);

  const field = screen.getByLabelText('Bug report description');
  expect(field.props.maxLength).toBe(MAX_DESCRIPTION_LENGTH);
  fireEvent.changeText(screen.getByLabelText('Bug report name'), 'Alex');
  fireEvent.changeText(screen.getByLabelText('Bug report email'), 'alex@example.com');
  fireEvent.changeText(field, `${'a'.repeat(59)}\u{1F600} crashed`);
  fireEvent.press(screen.getByLabelText('Submit bug report'));
  await act(async () => {
    fireEvent.press(screen.getByLabelText('Accept and send bug report'));
  });

  expect(alert).not.toHaveBeenCalled();
  expect(open).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Merci! Report ready')).toBeOnTheScreen();
  jest.restoreAllMocks();
});
