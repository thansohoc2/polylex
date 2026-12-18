import type { CefrLevel, LanguageDto } from '../index';

export interface CreateVocabularyPayload {
  term: string;
  languageCode: string;
  cefrLevel?: CefrLevel | string;
  partOfSpeech?: string;
  phonetic?: string;
  phoneticRomaji?: string;
  exampleSentence?: string;
  imageUrl?: string;
}

export interface AddTranslationPayload {
  targetLanguageCode: string;
  translation: string;
  definition?: string;
  exampleTranslation?: string;
  notes?: string;
}

export interface VocabularyQueryParams {
  languageCode?: string;
  cefrLevel?: CefrLevel;
  search?: string;
  page?: number;
  limit?: number;
}

export interface TtsPreviewPayload {
  term: string;
  languageCode: string;
}

export interface SpeechRecognitionPayload {
  languageCode: string;
  audioBase64: string;
  audioMimeType?: string;
  targetText: string;
}

export interface SpeechRecognitionResult {
  transcript: string;
  confidence: number;
  accuracyPercent: number;
  /** Present when a pronunciation-assessment provider scored the audio. */
  assessment?: PronunciationAssessment;
}

export type PronunciationErrorType =
  | 'None'
  | 'Mispronunciation'
  | 'Omission'
  | 'Insertion'
  | 'UnexpectedBreak'
  | 'MissingBreak'
  | 'Monotone';

export interface PhonemeScore {
  /** IPA symbol for English, provider symbol otherwise. */
  phoneme: string;
  accuracy: number;
}

export interface WordPronunciation {
  word: string;
  accuracy: number;
  errorType: PronunciationErrorType;
  phonemes: PhonemeScore[];
}

/** Sound-by-sound pronunciation scores (0-100). */
export interface PronunciationAssessment {
  provider: 'azure';
  pronunciation: number;
  accuracy: number;
  fluency: number;
  completeness: number;
  prosody: number | null;
  words: WordPronunciation[];
}

export interface VocabularyTranslationDto {
  translation: string;
  targetLanguage: Pick<LanguageDto, 'code' | 'name'>;
}

export interface VocabularyBaseDto {
  id: string;
  term: string;
  phonetic?: string | null;
  phoneticRomaji?: string | null;
  exampleSentence?: string | null;
  audioUrl?: string | null;
  cefrLevel?: string | null;
  partOfSpeech?: string | null;
  imageUrl?: string | null;
  language: Pick<LanguageDto, 'code' | 'name'>;
  translations: VocabularyTranslationDto[];
}

export interface VocabularyListResponse {
  items: VocabularyBaseDto[];
  total: number;
  page: number;
  limit: number;
  totalPages?: number;
}

export interface UserVocabularyListItemDto {
  id: string;
  memoryStrength: number;
  reviewCount: number;
  isLeech: boolean;
  isLearned: boolean;
  sourceType?: string | null;
  vocabularyBase: VocabularyBaseDto;
}

export interface UserVocabularyListResponse {
  items: UserVocabularyListItemDto[];
  total: number;
  page: number;
  limit: number;
  totalPages?: number;
}

export interface VocabularyAudioResponse {
  audioUrl: string | null;
  reason?: string;
}