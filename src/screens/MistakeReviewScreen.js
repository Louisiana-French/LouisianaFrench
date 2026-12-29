import { Ionicons } from '@expo/vector-icons';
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

import {
  getAllActivities
} from '../data/lessonLoader';

import SafeScreenView from '../components/SafeScreenView';

import { countedStep, saveOnce } from '../utils/activityOutcome';
import {
  updateCardReview
} from '../utils/spacedRepetition';

import {
  getPendingMistakes,
  recordPracticeCompletion,
  recordStudyAndXp,
  removePendingMistake,
  updateWordProgress
} from '../utils/storage';
import { warn } from '../utils/warn';

export default function MistakeReviewScreen({
  route,
  navigation
}) {
  const {
    language,
    lessonTitle,
    mistakes,
    lessonXp
  } = route.params;

  // What the shown answer has stored so far, for a retry after a failed save.
  const savedRef = useRef({});

  const homeMode =
    route.params?.source ===
    'home';

  const initialQueue =
    homeMode
      ? []
      : mistakes || [];

  const [
    queue,
    setQueue
  ] = useState(
    () => initialQueue
  );

  const [
    resolvedCount,
    setResolvedCount
  ] = useState(0);

  const [
    initialTotal,
    setInitialTotal
  ] = useState(
    initialQueue.length
  );

  const [
    queueRevision,
    setQueueRevision
  ] = useState(0);

  const [
    loading,
    setLoading
  ] = useState(
    homeMode
  );

  useEffect(() => {
    if (!homeMode) {
      return;
    }

    let gone = false;
    async function loadPendingQueue() {
      const pending =
        await getPendingMistakes(
          language
        );

      const activities =
        new Map(
          getAllActivities(
            language
          ).map(
            (activity) => [
              activity.cardId,
              activity
            ]
          )
        );

      const resolved = [];

      for (
        const record
        of pending
      ) {
        // Home still counts a null or blank value. Review can only use a Card record.
        if (
          record == null ||
          typeof record !== 'object' ||
          typeof record.cardId !== 'string' ||
          record.cardId.trim() === ''
        ) {
          continue;
        }

        const activity =
          activities.get(
            record.cardId
          );

        if (activity) {
          resolved.push({
            ...activity,
            userAnswer:
              record.answer
          });
        } else {
          await removePendingMistake(
            language,
            record.cardId
          ).catch(warn('Old Card could not be removed', 'old_card_not_removed'));
        }
      }

      if (gone) return;

      setQueue(
        resolved
      );

      setInitialTotal(
        resolved.length
      );

      setResolvedCount(
        0
      );

      setLoading(
        false
      );

      if (
        !resolved.length
      ) {
        navigation.popTo(
          'Home',
          { language }
        );
      }
    }

    loadPendingQueue().catch((error) => {
      warn('Mistakes could not load', 'mistakes_load_failed')(error);
      if (gone) return;
      if (navigation.canGoBack()) navigation.goBack();
      else navigation.popTo('Home', { language });
    });

    return () => {
      gone = true;
    };
  }, [
    homeMode,
    language,
    navigation
  ]);

  useEffect(() => {
    if (
      loading ||
      homeMode ||
      queue.length
    ) {
      return;
    }

    navigation.replace(
      'LessonComplete',
      {
        lessonTitle,

        xpEarned:
          lessonXp || 0,

        mistakesCount:
          0,

        streak:
          null,

        scoreEarned:
          null,

        scorePossible:
          null,

        language
      }
    );
  }, [
    homeMode,
    language,
    lessonTitle,
    lessonXp,
    loading,
    navigation,
    queue.length
  ]);

  if (loading) {
    return null;
  }

  if (!queue.length) {
    return null;
  }

  const current =
    queue[0];

  const totalMistakes =
    initialTotal ||
    queue.length;

  const currentMistakeNumber =
    Math.min(
      resolvedCount + 1,
      totalMistakes
    );

  const progressPct =
    totalMistakes
      ? Math.round(
          (
            currentMistakeNumber /
            totalMistakes
          ) * 100
        )
      : 0;

  async function handleCorrect() {
    const saved = savedRef.current;
    await countedStep(saved, 'answer_saved', language, async () => {
      await saveOnce(saved, 'card', () => updateCardReview(current.cardId, 4));

      if (current.rowId) {
        await saveOnce(saved, 'word', () => updateWordProgress(language, current.rowId, true));
      }

      await removePendingMistake(
        language,
        current.cardId
      );

      if (
        !(
          await getPendingMistakes(
            language
          )
        ).length
      ) {
        await recordPracticeCompletion(
          language,
          'mistakeReview'
        );
      }
    });

    const remaining =
      queue.slice(1);

    if (
      remaining.length > 0
    ) {
      savedRef.current = {};
      setQueue(
        remaining
      );

      setResolvedCount(
        (count) =>
          count + 1
      );

      setQueueRevision(
        (revision) =>
          revision + 1
      );

      return;
    }

    // The Lesson saved its own XP before this screen opened.
    const updatedProfile = await countedStep(saved, 'mistake_review_finished', language, () => recordStudyAndXp(language, 10));

    if (homeMode) {
      navigation.popTo(
        'Home',
        { language }
      );
    } else {
      navigation.replace(
        'LessonComplete',
        {
          lessonTitle,

          xpEarned:
            (lessonXp || 0) + 10,

          mistakesCount:
            totalMistakes,

          streak:
            updatedProfile.streak,

          scoreEarned:
            null,

          scorePossible:
            null,

          language
        }
      );
    }
  }

  async function handleWrong(
    userAnswer
  ) {
    /*
     * Keep the card unresolved, but move it
     * to the back of the queue.
     *
     * This is the crash fix from before:
     * Continue advances to the next mistake
     * instead of leaving the renderer stranded.
     */
    setQueue(
      (currentQueue) => {
        if (
          !currentQueue.length
        ) {
          return currentQueue;
        }

        const [
          missedCard,
          ...rest
        ] = currentQueue;

        return [
          ...rest,
          {
            ...missedCard,
            userAnswer
          }
        ];
      }
    );

    setQueueRevision(
      (revision) =>
        revision + 1
    );
  }

  return (
    <SafeScreenView
      style={
        styles.container
      }
      testID="mistake-review-screen"
    >
      <KeyboardAvoidingView style={styles.keyboardArea} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View
        style={
          styles.inner
        }
      >
        <View
          style={
            styles.reviewHeader
          }
        >
          <View style={styles.headerRow}>
            <TouchableOpacity
              style={styles.homeButton}
              onPress={() => navigation.popTo('Home', { language })}
              accessibilityRole="button"
              accessibilityLabel="Back to Home"
              testID="mistake-review-home-button"
            >
              <Ionicons name="home" size={21} color="#9A3412" />
            </TouchableOpacity>
            <Text style={styles.header}>Mistake Review</Text>
            <View style={styles.headerBalance} />
          </View>

          <Text
            style={
              styles.sub
            }
          >
            Let’s fix the questions you missed.
          </Text>

          <Text
            style={
              styles.reviewCount
            }
            testID="mistake-review-progress"
          >
            {
              currentMistakeNumber
            } / {
              totalMistakes
            }
          </Text>

          <View
            style={
              styles.reviewProgressBg
            }
          >
            <View
              style={[
                styles.reviewProgressFill,
                {
                  width:
                    `${progressPct}%`
                }
              ]}
            />
          </View>
        </View>

        <View style={styles.questionShell}>
          <ActivityRenderer
            key={`${current.cardId}-mistake-${queueRevision}`}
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
            allowSkip={
              false
            }
            testIDPrefix="mistake-review"
          />
        </View>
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
        '#FFF7ED'
    },

    keyboardArea: { flex: 1 },
    inner: {
      flex: 1,
      padding: 18
    },

    questionShell: {
      flex: 1,
      backgroundColor: '#FFFFFF',
      borderRadius: 24,
      borderWidth: 1,
      borderColor: '#FED7AA',
      overflow: 'hidden'
    },

    reviewHeader: {
      backgroundColor:
        '#FFFFFF',

      borderRadius:
        22,

      paddingHorizontal:
        18,

      paddingTop:
        18,

      paddingBottom:
        16,

      marginBottom:
        4,

      borderWidth:
        1,

      borderColor:
        '#FED7AA'
    },

    headerRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 },
    homeButton: {
      width: 44,
      height: 44,
      borderRadius: 14,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: '#FFEDD5'
    },
    // As wide as the Home button, so the title stays in the middle.
    headerBalance: { width: 44 },

    header: {
      flex: 1,
      fontSize: 24,
      fontWeight: '900',
      color: '#9A3412',
      textAlign: 'center'
    },

    sub: {
      color:
        '#7C2D12',

      marginBottom:
        10,

      fontWeight:
        '700',

      textAlign:
        'center'
    },

    reviewCount: {
      marginTop:
        2,

      fontSize:
        14,

      fontWeight:
        '900',

      color:
        '#9A3412',

      textAlign:
        'center'
    },

    reviewProgressBg: {
      height:
        10,

      backgroundColor:
        '#FED7AA',

      borderRadius:
        999,

      marginTop:
        12,

      overflow:
        'hidden'
    },

    reviewProgressFill: {
      height:
        10,

      backgroundColor:
        '#F97316',

      borderRadius:
        999
    }
  });