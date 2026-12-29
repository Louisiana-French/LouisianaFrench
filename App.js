import { NavigationContainer } from '@react-navigation/native';
import { createStackNavigator } from '@react-navigation/stack';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import {
  initialWindowMetrics,
  SafeAreaProvider
} from 'react-native-safe-area-context';

import { AccountProvider } from './src/account/AccountProvider';
import AdvancedScreen from './src/screens/AdvancedScreen';
import DailyReviewScreen from './src/screens/DailyReviewScreen';
import DictionaryScreen from './src/screens/DictionaryScreen';
import HomeScreen from './src/screens/HomeScreen';
import LanguageSelectScreen from './src/screens/LanguageSelectScreen';
import LessonCompleteScreen from './src/screens/LessonCompleteScreen';
import LessonRunner from './src/screens/LessonRunner';
import LoadingScreen from './src/screens/LoadingScreen';
import MistakeReviewScreen from './src/screens/MistakeReviewScreen';
import { requestAgeGroup } from './src/ageSignal/ageSignal';
import { launchBegan } from './src/reporting/launch';
import { logCode, startReporting } from './src/reporting/reporting';
import { loadSentrySender } from './src/reporting/sentrySender';
import { setAppAudioMode } from './src/utils/audioMode';

const Stack = createStackNavigator();

export default function App() {
  useEffect(() => {
    async function configureAudio() {
      try {
        await setAppAudioMode();
      } catch (error) {
        console.log('Audio setup error:', error);
        logCode('audio_setup_failed');
      }
    }

    void configureAudio();
    // California AB 1043 asks for the store's age signal on every launch. The app applies
    // no age rule and keeps nothing, so the answer is dropped.
    void requestAgeGroup();
    // Reads the learner's answer on app health reports, and loads Sentry only after a yes. It
    // never rejects.
    void startReporting(loadSentrySender);
    launchBegan();
  }, []);

  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <AccountProvider>
        <NavigationContainer>
          <StatusBar style="dark" />
          <Stack.Navigator
            initialRouteName="Loading"
            screenOptions={{ headerShown: false }}
          >
            <Stack.Screen name="Loading" component={LoadingScreen} />
            <Stack.Screen name="LanguageSelect" component={LanguageSelectScreen} />
            <Stack.Screen name="Home" component={HomeScreen} />
            <Stack.Screen name="Lesson" component={LessonRunner} />
            <Stack.Screen name="MistakeReview" component={MistakeReviewScreen} />
            <Stack.Screen name="LessonComplete" component={LessonCompleteScreen} />
            <Stack.Screen name="DailyReview" component={DailyReviewScreen} />
            <Stack.Screen name="Advanced" component={AdvancedScreen} />
            <Stack.Screen name="Dictionary" component={DictionaryScreen} />
          </Stack.Navigator>
        </NavigationContainer>
      </AccountProvider>
    </SafeAreaProvider>
  );
}
