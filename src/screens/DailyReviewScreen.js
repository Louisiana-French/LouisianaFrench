import {
  useEffect,
  useRef,
  useState
} from 'react';

import {
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View
} from 'react-native';

import ActivityRenderer from '../components/ActivityRenderer';
import ProgressHeader from '../components/ProgressHeader';
import SafeScreenView from '../components/SafeScreenView';

import { countedStep, recordActivityOutcome } from '../utils/activityOutcome';

import {
  getDailyReviewQueue
} from '../utils/reviewQueue';

import {
  getTodayKey,
  markLanguageDailyReviewDone,
  recordStudyAndXp
} from '../utils/storage';

export default function DailyReviewScreen({
  route,
  navigation
}) {
  const {
    language
  } = route.params;

  const [
    queue,
    setQueue
  ] = useState([]);

  const [
    index,
    setIndex
  ] = useState(0);

  const [
    xp,
    setXp
  ] = useState(0);

  const [
    mistakes,
    setMistakes
  ] = useState([]);

  const answerRef = useRef(null);

  const [
    loading,
    setLoading
  ] = useState(true);

  useEffect(() => {
    async function init() {
      try {
        setQueue(
          await getDailyReviewQueue(
            language
          )
        );
      } catch {
        setQueue([]);
      }
      setLoading(false);
    }

    void init();
  }, [language]);

  if (loading) {
    return null;
  }

  if (!queue.length) {
    return (
      <SafeScreenView style={styles.container} testID="daily-review-screen">
        <View style={styles.emptyState} testID="daily-review-empty">
          <Text style={styles.emptyTitle}>Daily Review</Text>
          <Text style={styles.emptyMessage}>No review cards are due right now.</Text>
          <TouchableOpacity
            accessibilityRole="button"
            style={styles.emptyButton}
            onPress={() => navigation.popTo('Home', { language })}
            testID="daily-review-home"
          >
            <Text style={styles.emptyButtonText}>Back to Home</Text>
          </TouchableOpacity>
        </View>
      </SafeScreenView>
    );
  }

  const current =
    queue[index];

  // As in LessonRunner: a retry after a failed save goes on with the same answer.
  async function handleAnswer(wasCorrect, userAnswer) {
    if (answerRef.current?.index !== index) {
      answerRef.current = {
        index,
        saved: {},
        mistakes: wasCorrect ? mistakes : [...mistakes, { ...current, userAnswer }]
      };
    }
    const answer = answerRef.current;
    const outcome = await recordActivityOutcome({
      sessionKind: 'dailyReview',
      language,
      activity: current,
      wasCorrect,
      userAnswer,
      isLastActivity: index >= queue.length - 1,
      mistakeCount: answer.mistakes.length,
      saved: answer.saved
    });
    const nextXp = xp + outcome.xpDelta;

    if (outcome.nextStep === 'advance') {
      setMistakes(answer.mistakes);
      setXp(nextXp);
      setIndex((i) => i + 1);
      return;
    }

    const profile = await countedStep(answer.saved, 'daily_review', language, async () => {
      await markLanguageDailyReviewDone(language, getTodayKey());
      return recordStudyAndXp(language, nextXp);
    });
    navigation.replace('LessonComplete', {
      lessonTitle: 'Daily Review',
      xpEarned: nextXp,
      mistakesCount: answer.mistakes.length,
      streak: profile.streak,
      scoreEarned: null,
      scorePossible: null,
      language
    });
  }

  const handleCorrect = () => handleAnswer(true, null);
  const handleWrong = (userAnswer) => handleAnswer(false, userAnswer);

  return (
    <SafeScreenView
      style={
        styles.container
      }
      testID="daily-review-screen"
    >
      <KeyboardAvoidingView style={styles.keyboardArea} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View
        style={
          styles.inner
        }
      >
        <ProgressHeader
          current={
            index + 1
          }
          total={
            queue.length
          }
          xp={
            xp
          }
          title="Daily Review"
          modeLabel="Across all units"
          language={
            language
          }
          countTestID="daily-review-due-count"
        />

        <Text
          style={
            styles.sub
          }
        >
          Cards due now, with missed Cards first.
        </Text>

        <ActivityRenderer
          key={
            current.cardId
          }
          activity={
            current
          }
          language={
            language
          }
          onCorrect={
            handleCorrect
          }
          onWrong={
            handleWrong
          }
          testIDPrefix="daily-review"
        />
      </View>
      </KeyboardAvoidingView>
    </SafeScreenView>
  );
}

const styles =
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor:
        '#F0F9FF'
    },

    keyboardArea: { flex: 1 },
    inner: {
      flex: 1,
      paddingHorizontal:
        18,
      paddingBottom:
        18
    },

    sub: {
      marginBottom:
        14,
      color:
        '#475569',
      fontWeight:
        '700'
    },

    emptyState: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
    emptyTitle: { fontSize: 28, fontWeight: '900', color: '#17324D' },
    emptyMessage: { marginTop: 10, color: '#475569', fontWeight: '700', textAlign: 'center' },
    emptyButton: {
      marginTop: 22,
      backgroundColor: '#2771CB',
      borderRadius: 18,
      paddingVertical: 14,
      paddingHorizontal: 22,
      minWidth: 180,
      alignItems: 'center'
    },
    emptyButtonText: { color: '#FFFFFF', fontWeight: '900', fontSize: 16 }
  });
