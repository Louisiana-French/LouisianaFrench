import { useEffect, useRef } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import {
  getDefaultLanguage,
  hasSelectedLanguage,
  migrateLegacyCardIds
} from '../utils/storage';
import { warn } from '../utils/warn';

export default function LoadingScreen({ navigation }) {
  const opacity = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    // The app opens even when storage fails; it then asks for the Language again.
    async function leave() {
      await migrateLegacyCardIds().catch(warn('Card ids could not be moved yet', 'card_ids_not_moved'));
      const [selected, savedLanguage] = await Promise.all([hasSelectedLanguage(), getDefaultLanguage()])
        .catch(warn('Saved Language could not load', 'saved_language_load_failed')) ?? [];

      Animated.timing(opacity, {
        toValue: 0,
        duration: 500,
        useNativeDriver: true,
      }).start(() => {
        if (!selected) {
          navigation.replace('LanguageSelect');
        } else {
          navigation.replace('Home', {
            language: savedLanguage || 'cajun',
          });
        }
      });
    }

    const timer = setTimeout(() => void leave(), 2500);

    return () => {
      clearTimeout(timer);
    };
  }, [navigation, opacity]);

  return (
    <View style={styles.container}>
      <Animated.Image
        source={require('../../assets/images/loading.gif')}
        style={[styles.image, { opacity }]}
        resizeMode="contain"
        testID="loading-language-logo"
      />

      <Text style={styles.header}>Learn</Text>
      <Text style={styles.header}>Louisiana Languages</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#2771CB',
  },

  image: {
    width: 250,
    height: 250,
    marginBottom: 20,
  },

  header: {
    fontSize: 30,
    fontWeight: 'bold',
    color: '#fff',
  },
});