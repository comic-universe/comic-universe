import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import ptBR from './locales/pt-BR.json'
import ptPT from './locales/pt-PT.json'
import en from './locales/en.json'
import es from './locales/es.json'

export const supportedLanguages = ['pt-BR', 'pt-PT', 'en', 'es'] as const
export type SupportedLanguage = (typeof supportedLanguages)[number]

/** The language chosen in Settings (stores/SettingsStore), read before React starts. */
function savedLanguage(): SupportedLanguage | null {
  try {
    const raw = window.localStorage.getItem('comic-universe:settings')
    const language = raw ? (JSON.parse(raw) as { state?: { language?: string } }).state?.language : null
    return supportedLanguages.find((entry) => entry === language) ?? null
  } catch {
    return null
  }
}

/** The first of the system's preferred languages that the app has, else English. */
export function systemLanguage(): SupportedLanguage {
  const preferred = typeof navigator === 'undefined' ? [] : (navigator.languages ?? [navigator.language])
  for (const tag of preferred) {
    const lower = tag.toLowerCase()
    if (lower === 'pt-pt') return 'pt-PT'
    if (lower.startsWith('pt')) return 'pt-BR'
    if (lower.startsWith('es')) return 'es'
    if (lower.startsWith('en')) return 'en'
  }
  return 'en'
}

void i18n.use(initReactI18next).init({
  resources: {
    'pt-BR': {
      translation: ptBR
    },
    'pt-PT': {
      translation: ptPT
    },
    en: {
      translation: en
    },
    es: {
      translation: es
    }
  },
  supportedLngs: [...supportedLanguages],
  lng: savedLanguage() ?? systemLanguage(),
  fallbackLng: 'en',
  interpolation: {
    escapeValue: false
  }
})

export default i18n
