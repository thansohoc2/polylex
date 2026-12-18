import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import type {
  PronunciationAssessment,
  PronunciationErrorType,
  WordPronunciation,
} from '@polylex/shared-types';
import { getVoiceConfig } from './voice-map.constants';

/** Audio formats Azure's short-audio REST endpoint accepts. */
const AZURE_CONTENT_TYPES: Record<string, string> = {
  'audio/wav': 'audio/wav; codecs=audio/pcm; samplerate=16000',
  'audio/x-wav': 'audio/wav; codecs=audio/pcm; samplerate=16000',
  'audio/ogg': 'audio/ogg; codecs=opus',
};

/** Locales where Azure returns IPA phonemes. Others use the provider alphabet. */
const IPA_LOCALES = new Set(['en-US', 'en-GB']);

type Raw = Record<string, any>;

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n) : 0;
}

/** Azure nests scores under PronunciationAssessment or puts them inline depending on API version. */
function scores(node: Raw | undefined): Raw {
  return (node?.PronunciationAssessment as Raw | undefined) ?? node ?? {};
}

export interface AzureAssessmentResult {
  transcript: string;
  confidence: number;
  assessment: PronunciationAssessment;
}

/**
 * Parses Azure Speech pronunciation-assessment JSON (format=detailed).
 * Exported for unit tests.
 */
export function parseAzureAssessment(body: Raw): AzureAssessmentResult | null {
  if (body?.RecognitionStatus !== 'Success') return null;
  const best: Raw | undefined = body.NBest?.[0];
  if (!best) return null;

  const top = scores(best);
  const words: WordPronunciation[] = ((best.Words as Raw[] | undefined) ?? []).map((w) => {
    const ws = scores(w);
    return {
      word: String(w.Word ?? ''),
      accuracy: num(ws.AccuracyScore),
      errorType: (ws.ErrorType ?? 'None') as PronunciationErrorType,
      phonemes: ((w.Phonemes as Raw[] | undefined) ?? []).map((p) => ({
        phoneme: String(p.Phoneme ?? ''),
        accuracy: num(scores(p).AccuracyScore),
      })),
    };
  });

  return {
    transcript: String(best.Display ?? body.DisplayText ?? best.Lexical ?? '').trim(),
    confidence: num((best.Confidence ?? 0) * 100),
    assessment: {
      provider: 'azure',
      pronunciation: num(top.PronScore ?? top.AccuracyScore),
      accuracy: num(top.AccuracyScore),
      fluency: num(top.FluencyScore),
      completeness: num(top.CompletenessScore),
      prosody: top.ProsodyScore === undefined ? null : num(top.ProsodyScore),
      words,
    },
  };
}

/**
 * Sound-by-sound pronunciation scoring with Azure Speech.
 * Speech-to-text only checks *what* was said (and auto-corrects "tink" to
 * "think"); this checks *how* each phoneme was pronounced.
 */
@Injectable()
export class PronunciationService {
  private readonly logger = new Logger(PronunciationService.name);
  private readonly key: string;
  private readonly region: string;
  private readonly enabled: boolean;

  constructor(config: ConfigService) {
    this.key = config.get<string>('AZURE_SPEECH_KEY', '') ?? '';
    this.region = config.get<string>('AZURE_SPEECH_REGION', '') ?? '';
    this.enabled = !!config.get<boolean>('AZURE_SPEECH_ENABLED', false) && !!this.key && !!this.region;
  }

  /** True when Azure is configured and can read this audio format. */
  canAssess(audioMimeType?: string): boolean {
    const mime = audioMimeType?.split(';')[0].trim().toLowerCase() ?? '';
    return this.enabled && mime in AZURE_CONTENT_TYPES;
  }

  async assess(
    base64Audio: string,
    languageCode: string,
    referenceText: string,
    audioMimeType: string,
  ): Promise<AzureAssessmentResult | null> {
    const mime = audioMimeType.split(';')[0].trim().toLowerCase();
    const locale = getVoiceConfig(languageCode, 'FEMALE').languageCode;
    const config = {
      ReferenceText: referenceText,
      GradingSystem: 'HundredMark',
      Granularity: 'Phoneme',
      Dimension: 'Comprehensive',
      EnableMiscue: true,
      EnableProsodyAssessment: locale === 'en-US',
      ...(IPA_LOCALES.has(locale) ? { PhonemeAlphabet: 'IPA' } : {}),
    };

    const url =
      `https://${this.region}.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1` +
      `?language=${encodeURIComponent(locale)}&format=detailed`;

    try {
      const response = await axios.post(url, Buffer.from(base64Audio, 'base64'), {
        headers: {
          'Ocp-Apim-Subscription-Key': this.key,
          'Content-Type': AZURE_CONTENT_TYPES[mime],
          Accept: 'application/json',
          'Pronunciation-Assessment': Buffer.from(JSON.stringify(config)).toString('base64'),
        },
        timeout: 30_000,
      });
      const parsed = parseAzureAssessment(response.data);
      if (!parsed) {
        this.logger.warn(`Azure assessment returned ${response.data?.RecognitionStatus ?? 'no result'}`);
      }
      return parsed;
    } catch (err) {
      const error = err as { response?: { status?: number }; message?: string };
      this.logger.error(`Azure assessment failed (${error.response?.status ?? 'network'}): ${error.message}`);
      return null;
    }
  }
}
