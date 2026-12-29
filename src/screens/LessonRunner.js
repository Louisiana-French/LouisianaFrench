import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react';

import {
  Animated,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  View
} from 'react-native';

import ActivityRenderer from '../components/ActivityRenderer';
import LessonPrefaceModal from '../components/LessonPrefaceModal';
import ProgressHeader from '../components/ProgressHeader';
import SafeScreenView from '../components/SafeScreenView';

import {
  getLessonById,
  getUnitPreface
} from '../data/lessonLoader';

import { countedStep, recordActivityOutcome, saveOnce } from '../utils/activityOutcome';

import { getDueReviewItems } from '../utils/spacedRepetition';

import {
  isPrefaceRead,
  markLessonComplete,
  markPrefaceRead,
  recordStudyAndXp,
  setLastWorkedUnit
} from '../utils/storage';
import { warn } from '../utils/warn';

export default function LessonRunner({
  route,
  navigation
}) {
  const {
    language,
    lessonId,
    startActivityIndex,
    debugJump
  } = route.params;

  const lesson = useMemo(
    () =>
      getLessonById(
        language,
        lessonId
      ),
    [
      language,
      lessonId
    ]
  );

  const [
    activities,
    setActivities
  ] = useState([]);

  const [
    index,
    setIndex
  ] = useState(0);

  const [
    lessonXp,
    setLessonXp
  ] = useState(0);

  const [
    mistakes,
    setMistakes
  ] = useState([]);

  const [
    scoreEarned,
    setScoreEarned
  ] = useState(0);

  const [
    prefaceVisible,
    setPrefaceVisible
  ] = useState(false);

  const [
    prefaceMode,
    setPrefaceMode
  ] = useState('start');

  const appliedStartIndex =
    useRef(
      false
    );

  const answerRef = useRef(null);

  const unitPreface =
    useMemo(
      () =>
        getUnitPreface(
          language,
          lesson?.unit
        ),
      [
        language,
        lesson?.unit
      ]
    );

  const fadeAnim =
    useRef(
      new Animated.Value(1)
    ).current;

  const slideAnim =
    useRef(
      new Animated.Value(0)
    ).current;

  useEffect(() => {
    if (!lesson) {
      navigation.popTo(
        'Home',
        { language }
      );

      return;
    }

    async function init() {
      // The Lesson opens even when saved progress can't be read or written.
      await setLastWorkedUnit(
        language,
        lesson.unit
      ).catch(warn('Last Unit could not be saved', 'last_unit_not_saved'));

      const due =
        await getDueReviewItems(
          lesson.activities || []
        ).catch(warn('Due Cards could not load', 'due_cards_load_failed')) ?? [];

      const dueIds =
        new Set(
          due.map(
            (d) => d.cardId
          )
        );

      const merged =
        (
          lesson.activities ||
          []
        ).map(
          (a) => ({
            ...a,
            isReview:
              dueIds.has(
                a.cardId
              )
          })
        );

      setActivities(
        merged
      );

      if (
        !appliedStartIndex.current &&
        typeof startActivityIndex ===
          'number' &&
        startActivityIndex >= 0 &&
        merged.length > 0
      ) {
        setIndex(
          Math.min(
            startActivityIndex,
            merged.length - 1
          )
        );
        appliedStartIndex.current =
          true;
      }
    }

    void init();
  }, [
    lesson,
    language,
    navigation,
    startActivityIndex
  ]);

  useEffect(() => {
    if (
      !lesson ||
      !unitPreface ||
      debugJump
    ) {
      return;
    }

    if (
      lesson.lessonNumberInUnit !==
      1
    ) {
      return;
    }

    async function checkPreface() {
      const alreadyRead =
        await isPrefaceRead(
          unitPreface.id
        );

      if (!alreadyRead) {
        setPrefaceVisible(
          true
        );

        setPrefaceMode(
          'start'
        );
      }
    }

    checkPreface().catch(warn('Unit preface could not load', 'unit_preface_load_failed'));
  }, [
    lesson,
    unitPreface,
    debugJump
  ]);

  useEffect(() => {
    Animated.parallel([
      Animated.timing(
        fadeAnim,
        {
          toValue: 1,
          duration: 220,
          useNativeDriver: true
        }
      ),

      Animated.timing(
        slideAnim,
        {
          toValue: 0,
          duration: 220,
          useNativeDriver: true
        }
      )
    ]).start();
  }, [
    index,
    fadeAnim,
    slideAnim
  ]);

  function animateToNext(cb) {
    Animated.parallel([
      Animated.timing(
        fadeAnim,
        {
          toValue: 0,
          duration: 160,
          useNativeDriver: true
        }
      ),

      Animated.timing(
        slideAnim,
        {
          toValue: -12,
          duration: 160,
          useNativeDriver: true
        }
      )
    ]).start(() => {
      cb();

      slideAnim.setValue(
        12
      );

      fadeAnim.setValue(
        0
      );
    });
  }

  const handlePrefaceContinue =
    useCallback(
      async () => {
        if (unitPreface) {
          // The Lesson starts even when this fails. The note then shows again next time.
          await markPrefaceRead(
            unitPreface.id
          ).catch(warn('Unit note could not be marked as read', 'unit_note_not_marked'));
        }

        setPrefaceVisible(
          false
        );
      },
      [unitPreface]
    );

  const handlePrefaceClose =
    useCallback(
      () => {
        setPrefaceVisible(
          false
        );
      },
      []
    );

  const handleOpenPreface =
    useCallback(
      () => {
        setPrefaceMode(
          'reference'
        );

        setPrefaceVisible(
          true
        );
      },
      []
    );

  const accentColor =
    language === 'kreole'
      ? '#6D28D9'
      : '#2771CB';

  // Only the first-open "start" preface hides the Activity. Reference mode
  // (header Unit note / T-Boy's Advice) must keep ActivityRenderer mounted so
  // answers, attempts, and reveal state survive closing the note (#267).
  const startPrefaceOpen =
    prefaceVisible &&
    prefaceMode === 'start';

  const displayProgress =
    startPrefaceOpen
      ? 0
      : index + 1;

  if (
    !lesson ||
    activities.length === 0
  ) {
    return null;
  }

  const current =
    activities[index];

  const scoredPossible =
    lesson.type === 'review'
      ? 0
      : activities.filter(
          (a) =>
            a.type !==
            'intro_card'
        ).length;

  // The answer being saved. A retry after a failed save goes on with it, so nothing counts twice.
  function startAnswer(wasCorrect, userAnswer) {
    if (answerRef.current?.index !== index) {
      answerRef.current = {
        index,
        saved: {},
        mistakes: wasCorrect ? mistakes : [...mistakes, { ...current, userAnswer }]
      };
    }
    return answerRef.current;
  }

  async function handleAnswer(wasCorrect, userAnswer) {
    const answer = startAnswer(wasCorrect, userAnswer);
    const outcome = await recordActivityOutcome({
      sessionKind: 'lesson',
      language,
      activity: current,
      wasCorrect,
      userAnswer,
      lessonId: lesson.id,
      lessonType: lesson.type,
      isLastActivity: index >= activities.length - 1,
      mistakeCount: answer.mistakes.length,
      saved: answer.saved
    });
    const nextXp = lessonXp + outcome.xpDelta;

    if (outcome.nextStep === 'advance') {
      setMistakes(answer.mistakes);
      if (outcome.countsTowardScore) setScoreEarned((v) => v + 1);
      setLessonXp(nextXp);
      animateToNext(() => setIndex((i) => i + 1));
      return;
    }

    // Every question is answered, so the Lesson is saved before anything else opens.
    await countedStep(answer.saved, 'lesson_finished', language, async () => {
      await saveOnce(answer.saved, 'xp', async () => {
        answer.profile = await recordStudyAndXp(language, nextXp);
      });
      await saveOnce(answer.saved, 'done', () => markLessonComplete(language, lesson.id));
    });

    const lessonTitle = `${lesson.unitTitle} — ${lesson.lessonTitle}`;
    if (outcome.nextStep === 'mistakeReview') {
      navigation.replace('MistakeReview', {
        language,
        lessonId,
        lessonTitle,
        mistakes: answer.mistakes,
        lessonXp: nextXp
      });
      return;
    }

    navigation.replace('LessonComplete', {
      lessonTitle,
      xpEarned: nextXp,
      mistakesCount: mistakes.length,
      streak: answer.profile.streak,
      scoreEarned: lesson.type === 'review' ? null : scoreEarned + (outcome.countsTowardScore ? 1 : 0),
      scorePossible: lesson.type === 'review' ? null : scoredPossible,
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
    >
      <KeyboardAvoidingView style={styles.keyboardArea} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View
        style={
          styles.inner
        }
      >
        <ProgressHeader
          current={
            displayProgress
          }
          total={
            activities.length
          }
          xp={
            lessonXp
          }
          title={
            lesson.unitTitle
          }
          modeLabel={
            startPrefaceOpen
              ? 'Before you begin'
              : lesson.lessonTitle
          }
          language={
            language
          }
          unitPreface={
            prefaceVisible
              ? undefined
              : unitPreface
          }
          onOpenPreface={
            handleOpenPreface
          }
        />

        {!startPrefaceOpen ? (
          <Animated.View
            testID="lesson-activity-shell"
            style={[
              styles.activityShell,
              {
                opacity:
                  fadeAnim,

                transform: [
                  {
                    translateX:
                      slideAnim
                  }
                ]
              }
            ]}
          >
            <ActivityRenderer
              key={
                current?.cardId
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
              onOpenPreface={
                unitPreface
                  ? handleOpenPreface
                  : undefined
              }
            />
          </Animated.View>
        ) : null}
      </View>
      </KeyboardAvoidingView>

      <LessonPrefaceModal
        preface={
          unitPreface
        }
        visible={
          prefaceVisible
        }
        mode={
          prefaceMode
        }
        onContinue={
          handlePrefaceContinue
        }
        onClose={
          handlePrefaceClose
        }
        accentColor={
          accentColor
        }
      />
    </SafeScreenView>
  );
}

const styles =
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor:
        '#F7FAFC'
    },

    keyboardArea: { flex: 1 },
    inner: {
      flex: 1,
      paddingHorizontal:
        18,
      paddingBottom:
        18
    },

    activityShell: {
      flex: 1
    }
  });