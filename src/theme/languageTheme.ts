import type { ImageSourcePropType } from 'react-native';

import type { Language } from '../leaderboard/leaderboardRpc';
import { accentFor } from './languageAccent';

export type LanguageTheme = {
  name: string; flag: ImageSourcePropType; accent: string; accentText: string; accentTint: string;
  field: [string, string]; subtitle: string; planField: string; progressFill: string; fieldInk: string;
};

const LOUISIANA_FRENCH: LanguageTheme = {
  name: 'Louisiana French', flag: require('../../assets/images/cajun_flag.png'),
  accent: accentFor('cajun'), accentText: '#2771CB', accentTint: '#EAF3FF',
  field: ['#498BDC', '#2771CB'], subtitle: '#DCEBFF', planField: '#102A43', progressFill: '#7DD3FC', fieldInk: '#102A43'
};
const KOURI_VINI: LanguageTheme = {
  name: 'Kouri-Vini', flag: require('../../assets/images/creole_flag.png'),
  accent: accentFor('kreole'), accentText: '#066B3F', accentTint: '#E7F5EE',
  field: ['#0AA35F', '#066B3F'], subtitle: '#E7F5EE', planField: '#064E32', progressFill: '#6EE7B7', fieldInk: '#064E32'
};

export const themeFor = (language: Language) => (language === 'kreole' ? KOURI_VINI : LOUISIANA_FRENCH);
