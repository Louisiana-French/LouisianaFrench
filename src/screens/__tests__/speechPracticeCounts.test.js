import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { requestRecordingPermissionsAsync } from 'expo-audio';

import * as reporting from '../../reporting/reporting';
import { installFakeRecorder } from '../../test/fixtures/fakeRecorder';
import SpeechPracticeScreen from '../SpeechPracticeScreen';

jest.mock('../../data/audioManifest', () => ({
  getAudioSource: jest.fn(() => 1)
}));

jest.mock('../../data/lessonLoader', () => ({
  getAllWords: jest.fn(() => [{ target: 'bonjour', english: 'hello', audioKey: 'bonjour' }]),
  getLessonsByLanguage: jest.fn(() => [{
    id: 'cajun_u01_l01',
    language: 'cajun',
    words: [{ rowId: 'w01', target: 'bonjour', english: 'hello', audioKey: 'bonjour' }]
  }])
}));

jest.mock('../../utils/storage', () => ({
  getLessonProgress: jest.fn(async () => ({})),
  getWordProgress: jest.fn(async () => ({})),
  recordPracticeCompletion: jest.fn(async () => {}),
  recordStudyAndXp: jest.fn(async () => {})
}));

let countStory;
const speechCounts = () => countStory.mock.calls.map(([count]) => count).filter((count) => count.story === 'speech_practice');

beforeEach(() => {
  countStory = jest.spyOn(reporting, 'countStory').mockReturnValue(false);
  requestRecordingPermissionsAsync.mockReset();
  requestRecordingPermissionsAsync.mockResolvedValue({ granted: true });
});
afterEach(() => countStory.mockRestore());

describe('Speech Practice takes counted for app health reports', () => {
  it('counts a kept take as worked, with the Language', async () => {
    installFakeRecorder();
    render(<SpeechPracticeScreen language="kreole" />);

    fireEvent.press(await screen.findByText('Record'));
    await waitFor(() => expect(screen.getByText('Stop recording')).toBeOnTheScreen());
    fireEvent.press(screen.getByText('Stop recording'));
    await waitFor(() => expect(screen.getByText('Play my recording')).toBeOnTheScreen());

    expect(speechCounts()).toEqual([{ story: 'speech_practice', outcome: 'worked', language: 'kreole' }]);
  });

  it('counts a denied microphone as refused, not as failed', async () => {
    installFakeRecorder();
    requestRecordingPermissionsAsync.mockResolvedValueOnce({ granted: false, canAskAgain: true });
    render(<SpeechPracticeScreen language="cajun" />);

    fireEvent.press(screen.getByText('Record'));
    await screen.findByText('Microphone permission was denied.');

    expect(speechCounts()).toEqual([{ story: 'speech_practice', outcome: 'refused', language: 'cajun' }]);
  });

  it('counts a permission request that throws as failed', async () => {
    installFakeRecorder();
    requestRecordingPermissionsAsync.mockRejectedValueOnce(new Error('Permission service is unavailable.'));
    render(<SpeechPracticeScreen language="cajun" />);

    fireEvent.press(screen.getByText('Record'));
    await screen.findByText('Permission service is unavailable.');

    expect(speechCounts().map((count) => count.outcome)).toEqual(['failed']);
  });

  it('counts a take that never starts as failed, once', async () => {
    jest.useFakeTimers();
    try {
      const recorder = installFakeRecorder();
      recorder.record.mockImplementation(() => {});
      render(<SpeechPracticeScreen language="cajun" />);
      fireEvent.press(screen.getByText('Record'));
      await screen.findByText('Recording. Say the phrase, then tap Stop recording.');

      await act(async () => { jest.advanceTimersByTime(3000); });
      await screen.findByText('Recording did not start. Tap Record to try again.');

      expect(speechCounts().map((count) => count.outcome)).toEqual(['failed']);
    } finally {
      jest.useRealTimers();
    }
  });

  it('counts nothing for a take that is too short', async () => {
    installFakeRecorder({ durationMillis: 100 });
    render(<SpeechPracticeScreen language="cajun" />);

    fireEvent.press(await screen.findByText('Record'));
    await waitFor(() => expect(screen.getByText('Stop recording')).toBeOnTheScreen());
    fireEvent.press(screen.getByText('Stop recording'));
    await screen.findByText('That attempt was too short. Record the full phrase and try again.');

    expect(speechCounts()).toEqual([]);
  });

  it('counts a stopped take that left no file as failed', async () => {
    installFakeRecorder({ uri: null });
    render(<SpeechPracticeScreen language="cajun" />);

    fireEvent.press(await screen.findByText('Record'));
    await waitFor(() => expect(screen.getByText('Stop recording')).toBeOnTheScreen());
    fireEvent.press(screen.getByText('Stop recording'));
    await waitFor(() => expect(screen.getByText('Record')).toBeOnTheScreen());

    expect(speechCounts().map((count) => count.outcome)).toEqual(['failed']);
  });

  it('counts a blocked microphone as refused', async () => {
    installFakeRecorder();
    requestRecordingPermissionsAsync.mockResolvedValueOnce({ granted: false, canAskAgain: false });
    render(<SpeechPracticeScreen language="cajun" />);

    fireEvent.press(screen.getByText('Record'));
    await screen.findByRole('button', { name: 'Open Settings' });

    expect(speechCounts().map((count) => count.outcome)).toEqual(['refused']);
  });
});
