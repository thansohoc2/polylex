import axios from 'axios';
import { PronunciationService, parseAzureAssessment } from './pronunciation.service';
import { SpeechToTextService } from './speech.service';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

// Shape of Azure's short-audio REST response with format=detailed and a
// Pronunciation-Assessment header (scores nested under PronunciationAssessment).
const azureBody = {
  RecognitionStatus: 'Success',
  DisplayText: 'Think.',
  NBest: [
    {
      Confidence: 0.92,
      Lexical: 'think',
      Display: 'Think.',
      PronunciationAssessment: {
        AccuracyScore: 62,
        FluencyScore: 100,
        CompletenessScore: 100,
        PronScore: 71.4,
      },
      Words: [
        {
          Word: 'think',
          PronunciationAssessment: { AccuracyScore: 62, ErrorType: 'Mispronunciation' },
          Phonemes: [
            { Phoneme: 'θ', PronunciationAssessment: { AccuracyScore: 12 } },
            { Phoneme: 'ɪ', PronunciationAssessment: { AccuracyScore: 95 } },
            { Phoneme: 'ŋ', PronunciationAssessment: { AccuracyScore: 90 } },
            { Phoneme: 'k', PronunciationAssessment: { AccuracyScore: 51 } },
          ],
        },
      ],
    },
  ],
};

function config(values: Record<string, unknown>) {
  return { get: jest.fn((key: string, fallback?: unknown) => values[key] ?? fallback) } as any;
}

describe('parseAzureAssessment', () => {
  it('maps overall, word and phoneme scores', () => {
    const result = parseAzureAssessment(azureBody)!;
    expect(result.transcript).toBe('Think.');
    expect(result.confidence).toBe(92);
    expect(result.assessment).toMatchObject({
      provider: 'azure',
      pronunciation: 71,
      accuracy: 62,
      fluency: 100,
      completeness: 100,
      prosody: null,
    });
    expect(result.assessment.words[0]).toEqual({
      word: 'think',
      accuracy: 62,
      errorType: 'Mispronunciation',
      phonemes: [
        { phoneme: 'θ', accuracy: 12 },
        { phoneme: 'ɪ', accuracy: 95 },
        { phoneme: 'ŋ', accuracy: 90 },
        { phoneme: 'k', accuracy: 51 },
      ],
    });
  });

  it('accepts the older inline score format', () => {
    const inline = {
      RecognitionStatus: 'Success',
      NBest: [
        {
          Confidence: 0.8,
          Display: 'cat',
          AccuracyScore: 80,
          FluencyScore: 90,
          CompletenessScore: 100,
          PronScore: 85,
          Words: [{ Word: 'cat', AccuracyScore: 80, ErrorType: 'None', Phonemes: [{ Phoneme: 'k', AccuracyScore: 99 }] }],
        },
      ],
    };
    const result = parseAzureAssessment(inline)!;
    expect(result.assessment.pronunciation).toBe(85);
    expect(result.assessment.words[0].phonemes[0]).toEqual({ phoneme: 'k', accuracy: 99 });
  });

  it('returns null when nothing was recognised', () => {
    expect(parseAzureAssessment({ RecognitionStatus: 'NoMatch' })).toBeNull();
    expect(parseAzureAssessment({ RecognitionStatus: 'Success', NBest: [] })).toBeNull();
  });
});

describe('PronunciationService', () => {
  beforeEach(() => mockedAxios.post.mockReset());

  it('is off without key/region and only reads WAV or OGG', () => {
    expect(new PronunciationService(config({ AZURE_SPEECH_ENABLED: true })).canAssess('audio/wav')).toBe(false);
    const svc = new PronunciationService(
      config({ AZURE_SPEECH_ENABLED: true, AZURE_SPEECH_KEY: 'k', AZURE_SPEECH_REGION: 'southeastasia' }),
    );
    expect(svc.canAssess('audio/wav')).toBe(true);
    expect(svc.canAssess('audio/ogg;codecs=opus')).toBe(true);
    expect(svc.canAssess('audio/webm;codecs=opus')).toBe(false);
  });

  it('sends the reference text with IPA phonemes for English', async () => {
    mockedAxios.post.mockResolvedValue({ data: azureBody });
    const svc = new PronunciationService(
      config({ AZURE_SPEECH_ENABLED: true, AZURE_SPEECH_KEY: 'k', AZURE_SPEECH_REGION: 'southeastasia' }),
    );
    await svc.assess(Buffer.from('RIFF').toString('base64'), 'en', 'think', 'audio/wav');

    const [url, , options] = mockedAxios.post.mock.calls[0];
    expect(url).toContain('https://southeastasia.stt.speech.microsoft.com/');
    expect(url).toContain('language=en-US');
    const header = JSON.parse(
      Buffer.from((options as any).headers['Pronunciation-Assessment'], 'base64').toString(),
    );
    expect(header).toMatchObject({ ReferenceText: 'think', Granularity: 'Phoneme', PhonemeAlphabet: 'IPA' });
  });

  it('returns null instead of throwing when Azure fails', async () => {
    mockedAxios.post.mockRejectedValue(Object.assign(new Error('boom'), { response: { status: 401 } }));
    const svc = new PronunciationService(
      config({ AZURE_SPEECH_ENABLED: true, AZURE_SPEECH_KEY: 'k', AZURE_SPEECH_REGION: 'southeastasia' }),
    );
    await expect(svc.assess('AAAA', 'en', 'think', 'audio/wav')).resolves.toBeNull();
  });
});

describe('SpeechToTextService with pronunciation assessment', () => {
  beforeEach(() => mockedAxios.post.mockReset());

  it('uses Azure scores and skips STT similarity when assessment succeeds', async () => {
    mockedAxios.post.mockResolvedValue({ data: azureBody });
    const cfg = config({
      AZURE_SPEECH_ENABLED: true,
      AZURE_SPEECH_KEY: 'k',
      AZURE_SPEECH_REGION: 'southeastasia',
      WHISPER_STT_ENABLED: true,
      WHISPER_STT_URL: 'http://whisper:8000',
    });
    const service = new SpeechToTextService(cfg, new PronunciationService(cfg));
    const result = await service.transcribe('AAAA', 'en', 'think', 'audio/wav');
    expect(result.accuracyPercent).toBe(71);
    expect(result.assessment?.words[0].phonemes[0]).toEqual({ phoneme: 'θ', accuracy: 12 });
    expect(mockedAxios.post).toHaveBeenCalledTimes(1);
  });

  it('falls back to Whisper when Azure cannot score the audio', async () => {
    mockedAxios.post
      .mockResolvedValueOnce({ data: { RecognitionStatus: 'NoMatch' } })
      .mockResolvedValueOnce({ data: { transcript: 'think', confidence: 90 } });
    const cfg = config({
      AZURE_SPEECH_ENABLED: true,
      AZURE_SPEECH_KEY: 'k',
      AZURE_SPEECH_REGION: 'southeastasia',
      WHISPER_STT_ENABLED: true,
      WHISPER_STT_URL: 'http://whisper:8000',
    });
    const service = new SpeechToTextService(cfg, new PronunciationService(cfg));
    const result = await service.transcribe('AAAA', 'en', 'think', 'audio/wav');
    expect(result.assessment).toBeUndefined();
    expect(result.accuracyPercent).toBe(100);
    expect(mockedAxios.post.mock.calls[1][0]).toBe('http://whisper:8000/transcribe');
  });
});
