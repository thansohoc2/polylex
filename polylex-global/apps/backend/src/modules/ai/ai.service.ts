import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GoogleGenerativeAI, GenerativeModel, ResponseSchema, SchemaType } from '@google/generative-ai';
import { IsString } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { z } from 'zod';

export class GenerateExampleDto {
  @ApiProperty({ example: '550e8400-e29b-41d4-a716-446655440000' })
  @IsString()
  vocabularyBaseId!: string;

  @ApiProperty({ example: 'vi', description: 'Context language code' })
  @IsString()
  targetLanguageCode!: string;
}

export class AiHintDto {
  @ApiProperty()
  @IsString()
  term!: string;

  @ApiProperty({ example: 'en' })
  @IsString()
  termLanguageCode!: string;

  @ApiProperty({ example: 'vi' })
  @IsString()
  userNativeLanguageCode!: string;
}

export interface EnrichedWordResult {
  phonetic: string | null;
  phoneticRomaji: string | null;
  cefrLevel: string | null;
  partOfSpeech: string | null;
  translationText: string;
  exampleSentence: string | null;
}

export interface GeneratedPathVocab {
  term: string;
  phonetic?: string | null;
  phoneticRomaji?: string | null;
  cefrLevel?: string | null;
  partOfSpeech?: string | null;
  translation: string;
  exampleSentence?: string | null;
}

export interface GeneratedPathStage {
  order: number;
  title: string;
  description?: string | null;
  vocab: GeneratedPathVocab[];
}

export interface GeneratedPath {
  title: string;
  description?: string | null;
  emoji: string;
  stages: GeneratedPathStage[];
}

export interface LearningPathGenerationContext {
  currentCefrLevel: string;
  excludedTerms: string[];
  /** Fitted to the learner by the personalization module; defaults apply when absent. */
  wordsPerStage?: [number, number];
  stageCount?: [number, number];
  /** Words the learner keeps forgetting: reuse them (any level) in fitting stages. */
  reviewTerms?: string[];
  /** Topics the learner cares about, for example sentences and stage themes. */
  interestTopics?: string[];
  /** Short instructions from the learner analysis, in English. */
  guidance?: string[];
}

/** The AI's reading of a learner's signals. Learner-facing text is in their native language. */
export interface LearnerInsightText {
  summary: string;
  strengths: string[];
  focusAreas: { title: string; detail: string }[];
  nextSteps: string[];
  interestTopics: string[];
  pathGuidance: string[];
}

export interface WordAnalysisSection {
  title: string;
  summary: string | null;
  examples: string[];
}

export interface WordAnalysisResult {
  term: string;
  languageCode: string;
  nuance: WordAnalysisSection;
  nounForms?: WordAnalysisSection | null;
  verbForms?: WordAnalysisSection | null;
  adjectiveForms?: WordAnalysisSection | null;
  adverbForms?: WordAnalysisSection | null;
  tenseUsage?: WordAnalysisSection | null;
  prepositions?: WordAnalysisSection | null;
  phrasalVerbs?: WordAnalysisSection | null;
  collocations?: WordAnalysisSection | null;
}

// ─── Zod schemas for AI output validation ─────────────────────────────────────

const GeneratedPathVocabSchema = z.object({
  term: z.string(),
  phonetic: z.string().nullish(),
  phoneticRomaji: z.string().nullish(),
  cefrLevel: z.string().nullish(),
  partOfSpeech: z.string().nullish(),
  translation: z.string(),
  exampleSentence: z.string().nullish(),
});

const GeneratedPathStageSchema = z.object({
  order: z.number(),
  title: z.string(),
  description: z.string().nullish(),
  vocab: z.array(GeneratedPathVocabSchema).min(1),
});

/**
 * The same shape for Gemini's structured output. Constrained decoding keeps a
 * long answer valid JSON; without it the model now and then drops a stray
 * word between keys and the whole path fails to parse.
 */
const str = { type: SchemaType.STRING } as const;
const GENERATED_PATH_RESPONSE_SCHEMA: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: {
    title: str,
    description: str,
    emoji: str,
    stages: {
      type: SchemaType.ARRAY,
      items: {
        type: SchemaType.OBJECT,
        properties: {
          order: { type: SchemaType.INTEGER },
          title: str,
          description: str,
          vocab: {
            type: SchemaType.ARRAY,
            items: {
              type: SchemaType.OBJECT,
              properties: {
                term: str,
                phonetic: str,
                phoneticRomaji: { type: SchemaType.STRING, nullable: true },
                cefrLevel: str,
                partOfSpeech: str,
                translation: str,
                exampleSentence: str,
              },
              required: ['term', 'phonetic', 'cefrLevel', 'partOfSpeech', 'translation', 'exampleSentence'],
            },
          },
        },
        required: ['order', 'title', 'description', 'vocab'],
      },
    },
  },
  required: ['title', 'description', 'emoji', 'stages'],
};

const GeneratedPathSchema = z.object({
  title: z.string(),
  description: z.string().nullish(),
  emoji: z.string(),
  stages: z.array(GeneratedPathStageSchema).min(1),
});

/** Models sometimes wrap a list item in an object ({ title, detail }); keep its text. */
const looseText = (max: number) =>
  z.preprocess((value) => {
    if (value && typeof value === 'object') {
      const parts = Object.values(value as Record<string, unknown>).filter((v): v is string => typeof v === 'string');
      return parts.join(': ');
    }
    return value;
  }, z.string().min(1).transform((text) => text.slice(0, max)));

const LearnerInsightSchema = z.object({
  summary: looseText(700),
  strengths: z.array(looseText(240)).default([]).transform((a) => a.slice(0, 3)),
  focusAreas: z
    .array(z.object({ title: looseText(80), detail: looseText(320) }))
    .default([])
    .transform((a) => a.slice(0, 3)),
  nextSteps: z.array(looseText(240)).default([]).transform((a) => a.slice(0, 3)),
  interestTopics: z.array(looseText(60)).default([]).transform((a) => a.slice(0, 5)),
  pathGuidance: z.array(looseText(240)).default([]).transform((a) => a.slice(0, 4)),
});

export interface DialogueLine {
  speaker: 'A' | 'B';
  text: string;         // target language
  translation: string;  // native language translation
  vocabTerms: string[]; // subset of stage vocab appearing in this line
}

const DialogueLineSchema = z.object({
  speaker: z.enum(['A', 'B']),
  text: z.string().min(1),
  translation: z.string().min(1),
  vocabTerms: z.array(z.string()),
});

const DialogueSchema = z.array(DialogueLineSchema).min(6).max(20);

const WordAnalysisSectionSchema = z.object({
  title: z.string().min(1),
  summary: z.string().min(1).nullable(),
  examples: z
    .array(z.string().min(1))
    .nullable()
    .transform((value) => value ?? []),
});

const WordAnalysisSchema = z.object({
  term: z.string().min(1),
  languageCode: z.string().min(2),
  nuance: WordAnalysisSectionSchema,
  nounForms: WordAnalysisSectionSchema.nullish(),
  verbForms: WordAnalysisSectionSchema.nullish(),
  adjectiveForms: WordAnalysisSectionSchema.nullish(),
  adverbForms: WordAnalysisSectionSchema.nullish(),
  tenseUsage: WordAnalysisSectionSchema.nullish(),
  prepositions: WordAnalysisSectionSchema.nullish(),
  phrasalVerbs: WordAnalysisSectionSchema.nullish(),
  collocations: WordAnalysisSectionSchema.nullish(),
});

// ─── Video-related interfaces & schemas ───────────────────────────────────────

export interface RankedVideoResult {
  youtubeVideoId: string;
  relevanceScore: number;
  aiReason: string;
}

const RankedVideoSchema = z.object({
  youtubeVideoId: z.string().min(1),
  relevanceScore: z.number().min(0).max(1),
  aiReason: z.string().min(1),
});

const RankedVideosSchema = z.array(RankedVideoSchema).min(1).max(5);

/**
 * Returns a language-specific instruction for the `phoneticRomaji` field in AI prompts.
 * Japanese uses kanji+furigana+romaji format per user requirement.
 */
function getPhoneticRomajiGuide(langCode: string): string {
  const code = langCode.toLowerCase().split('-')[0];
  switch (code) {
    case 'ja':
      return (
        'for Japanese, provide kanji (if present) + furigana + romaji in format "漢字 (よみがな, romaji)". ' +
        'Examples: "食べる (たべる, taberu)", "花 (はな, hana)". ' +
        'If the word contains no kanji, use "よみがな (romaji)" format, e.g. "ありがとう (arigatou)". ' +
        'Never omit kanji for words that contain it.'
      );
    case 'zh':
      return 'Pinyin with tone marks, e.g. "nǐ hǎo". Always include tone marks. Do not omit.';
    case 'ko':
      return 'Revised Romanization of Korean (RR), e.g. "annyeonghaseyo".';
    case 'ar':
      return 'Standard Arabic romanization / transliteration, e.g. "marhaban".';
    case 'th':
      return 'RTGS romanization of Thai, e.g. "sawasdee".';
    case 'hi':
    case 'bn':
    case 'uk':
    case 'el':
    case 'he':
      return 'Latin romanization of the native script, e.g. for Hindi "namaste", Greek "kalimera".';
    default:
      return 'null — this language uses Latin script so romanization is not applicable.';
  }
}

@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);
  private gemini: GenerativeModel | null = null;
  private geminiJson: GenerativeModel | null = null;

  constructor(private readonly config: ConfigService) {
    const enabled = config.get<boolean>('GEMINI_ENABLED') === true;
    if (enabled) {
      const apiKey = config.get<string>('GEMINI_API_KEY') ?? '';
      const client = new GoogleGenerativeAI(apiKey);
      this.gemini = client.getGenerativeModel({ model: 'gemini-2.5-flash' });
      this.geminiJson = client.getGenerativeModel({
        model: 'gemini-2.5-flash',
        generationConfig: { responseMimeType: 'application/json' },
      });
    }
  }

  get isEnabled(): boolean {
    return this.gemini !== null;
  }

  private ensureEnabled() {
    if (!this.gemini) {
      throw new ServiceUnavailableException('AI features are not enabled');
    }
  }

  private async withRetry<T>(fn: () => Promise<T>, retries = 3): Promise<T> {
    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        return await fn();
      } catch (err: any) {
        const msg: string = err?.message ?? '';
        const is429 = msg.includes('429') || err?.status === 429;
        if (!is429) throw err;

        // Daily quota exhausted — retryDelay is "0s" or violation contains PerDay
        const isDailyQuota =
          msg.includes('PerDayPerProjectPerModel') ||
          msg.includes('"retryDelay":"0s"');
        if (isDailyQuota) {
          this.logger.error('Gemini daily free-tier quota exhausted. Enable billing at https://console.cloud.google.com or wait until quota resets.');
          throw new ServiceUnavailableException(
            'AI quota exhausted for today. Please try again tomorrow or enable billing on the API key project.',
          );
        }

        if (attempt < retries) {
          // Parse retryDelay from error message if available, default to 60s
          const match = msg.match(/"retryDelay":"(\d+)s"/);
          const delaySec = match ? parseInt(match[1], 10) : 60 * attempt;
          this.logger.warn(`Gemini 429 rate limit — retrying in ${delaySec}s (attempt ${attempt}/${retries})`);
          await new Promise((r) => setTimeout(r, delaySec * 1000));
        } else {
          throw err;
        }
      }
    }
    throw new Error('Max retries exceeded');
  }

  async generateContextSentence(term: string, languageCode: string, level: string): Promise<string> {
    this.ensureEnabled();

    const prompt =
      `You are a language teacher. Generate a single natural example sentence at ${level} CEFR level. ` +
      `Return ONLY the sentence.\n\nGenerate an example sentence using the word "${term}" in ${languageCode}.`;

    const result = await this.withRetry(() => this.gemini!.generateContent(prompt));
    return result.response.text().trim();
  }

  async generateMemoryHint(
    term: string,
    termLanguage: string,
    nativeLanguage: string,
  ): Promise<string> {
    this.ensureEnabled();

    const prompt =
      `You are a memory expert. Create a short, memorable mnemonic or association hint in ${nativeLanguage}. ` +
      `Return ONLY the hint (max 2 sentences).\n\n` +
      `Create a memory hint for the ${termLanguage} word "${term}" for a ${nativeLanguage} speaker.`;

    const result = await this.withRetry(() => this.gemini!.generateContent(prompt));
    return result.response.text().trim();
  }

  async enrichWord(
    term: string,
    sourceLanguageCode: string,
    targetLanguageCode: string,
  ): Promise<EnrichedWordResult> {
    this.ensureEnabled();

    const phoneticRomajiGuide = getPhoneticRomajiGuide(sourceLanguageCode);

    const prompt = `You are a professional linguist.

Analyze the word/phrase below and return a JSON object with exactly these keys:
- "phonetic": IPA phonetic transcription string, or null if not applicable
- "phoneticRomaji": ${phoneticRomajiGuide}
- "cefrLevel": CEFR level string (A1/A2/B1/B2/C1/C2), or null if unsure
- "partOfSpeech": primary part of speech in English (noun/verb/adjective/adverb/phrase/other), or null
- "translationText": translation into ${targetLanguageCode} — this is REQUIRED, never null
- "exampleSentence": one natural example sentence in ${sourceLanguageCode} at an appropriate level, or null

Word: "${term}"
Source language: ${sourceLanguageCode}
Target language: ${targetLanguageCode}`;

    const result = await this.withRetry(() => this.geminiJson!.generateContent(prompt));
    const raw = result.response.text().trim();

    // Strip any accidental markdown code fence
    const json = raw.replace(/^```json\n?/, '').replace(/\n?```$/, '').trim();
    const parsed = JSON.parse(json) as EnrichedWordResult;
    return parsed;
  }

  async generateWordAnalysis(
    term: string,
    languageCode: string,
    nativeLanguageCode: string,
    cefrLevel?: string | null,
    partOfSpeech?: string | null,
  ): Promise<WordAnalysisResult> {
    this.ensureEnabled();

    const safeLevel = cefrLevel?.trim() || 'B1';
    const safePartOfSpeech = partOfSpeech?.trim() || 'unknown';

    const prompt = `You are an expert language teacher and linguist.
Analyze the word/phrase "${term}" in ${languageCode} for a learner whose native language is ${nativeLanguageCode}.
Current CEFR level: ${safeLevel}. Part of speech hint: ${safePartOfSpeech}.

Return ONLY valid JSON with this exact structure:
{
  "term": "${term}",
  "languageCode": "${languageCode}",
  "nuance": {
    "title": "Nuance and meaning",
    "summary": "Clear explanation of the core meaning and its subtle differences.",
    "examples": ["short natural example 1", "short natural example 2"]
  },
  "nounForms": {
    "title": "Noun forms",
    "summary": "Different noun or count/non-count uses, if applicable.",
    "examples": ["example sentence 1", "example sentence 2"]
  },
  "verbForms": {
    "title": "Verb forms",
    "summary": "How the verb changes across forms, if applicable.",
    "examples": ["example sentence 1", "example sentence 2"]
  },
  "adjectiveForms": {
    "title": "Adjective forms",
    "summary": "Comparative/superlative or adjective patterns, if applicable.",
    "examples": ["example sentence 1", "example sentence 2"]
  },
  "adverbForms": {
    "title": "Adverb forms",
    "summary": "How the word behaves as an adverb or modifies a verb/adjective.",
    "examples": ["example sentence 1", "example sentence 2"]
  },
  "tenseUsage": {
    "title": "Tense usage",
    "summary": "How this word is used across common tenses.",
    "examples": ["example sentence 1", "example sentence 2"]
  },
  "prepositions": {
    "title": "Prepositions and collocations",
    "summary": "Common prepositions or patterns used with this word.",
    "examples": ["example sentence 1", "example sentence 2"]
  },
  "phrasalVerbs": {
    "title": "Phrasal verbs",
    "summary": "Relevant phrasal verbs and how they differ.",
    "examples": ["example sentence 1", "example sentence 2"]
  },
  "collocations": {
    "title": "Collocations",
    "summary": "Common expressions or word combinations.",
    "examples": ["example sentence 1", "example sentence 2"]
  }
}

Rules:
- Use the learner's native language for explanation clarity, but keep examples in ${languageCode} when possible.
- Keep each example short, natural, and realistic for a language learner.
- If a section does not really apply, set the value to null instead of inventing content.
- Do not add extra keys. Do not wrap in markdown code fences.
- Focus on practical language use rather than dictionary-only definitions.
- Prefer examples that clearly show nuance, grammar patterns, and common uses.
- Explicitly cover noun, verb, adjective, and adverb forms whenever the word allows them.
`;

    const result = await this.withRetry(() => this.geminiJson!.generateContent(prompt));
    const raw = result.response.text().trim();
    const cleaned = raw.replace(/^```json\n?/, '').replace(/\n?```$/, '').trim();

    let json: unknown;
    try {
      json = JSON.parse(cleaned);
    } catch {
      throw new ServiceUnavailableException('AI returned invalid JSON for word analysis');
    }

    try {
      return WordAnalysisSchema.parse(json);
    } catch (zodErr) {
      this.logger.error('Zod validation failed for AI word analysis', zodErr);
      throw new ServiceUnavailableException('AI returned malformed word analysis data');
    }
  }

  async generateLearningPath(
    goal: string,
    targetLanguage: string,
    nativeLanguage: string,
    targetCefrLevel: string,
    context?: LearningPathGenerationContext,
  ): Promise<GeneratedPath> {
    this.ensureEnabled();

    const phoneticRomajiGuide = getPhoneticRomajiGuide(targetLanguage);
    const wordsPerStage = context?.wordsPerStage ?? [8, 12];
    const stageCount = context?.stageCount ?? [5, 7];
    // Some words are dropped afterwards (too easy, already known); ask for a few spare ones per stage.
    const askPerStage = wordsPerStage[1] + Math.ceil(wordsPerStage[1] / 5);
    const personalBlock = buildPersonalBlock(context);

    const prompt = `You are an expert language curriculum designer.
Create a vocabulary learning path in ${targetLanguage} for a ${nativeLanguage} speaker.
Write the path title, description and stage titles and descriptions in ${nativeLanguage}.
Goal: "${goal}"
Learner's current level: ${context?.currentCefrLevel ?? targetCefrLevel}
Target level: ${targetCefrLevel}

Requirements:
- ${stageCount[0]}–${stageCount[1]} stages, each with exactly ${askPerStage} words (the app keeps the best ${wordsPerStage[1]}, so do not give fewer)
- Progress from simple to complex
- Every word must be suitable for the CEFR range from ${context?.currentCefrLevel ?? targetCefrLevel} through ${targetCefrLevel}; do not include easier words below the learner's current level
- Words must be practical and directly related to the goal
- Do not repeat a term within this path. Never number, suffix or tag a term to make it unique (no "word_v2", "word (2)"); choose a different word instead
- Every term is a real dictionary word or a common multi-word expression written normally (spaces, not underscores)
- Each word must teach something new: no padding with word families or near-synonyms of a word already in the path (not "suggest" and "suggestion", "statistic" and "statistics", "close", "finish" and "end"); pick the one form learners need most
- Do not use any of these terms; they are already mastered or below the intended level: ${JSON.stringify(context?.excludedTerms ?? [])}
- Each word must have: term, phonetic (IPA), phoneticRomaji, cefrLevel, partOfSpeech, translation (in ${nativeLanguage}), exampleSentence
- phoneticRomaji rule: ${phoneticRomajiGuide}
${personalBlock}
Return a JSON object with this exact format:
{
  "title": "Short path title",
  "description": "One sentence description",
  "emoji": "One representative emoji",
  "stages": [
    {
      "order": 1,
      "title": "Stage title",
      "description": "Stage description",
      "vocab": [
        {
          "term": "word",
          "phonetic": "IPA",
          "phoneticRomaji": "Pinyin/Romaji/transliteration, or omit for Latin-script languages",
          "cefrLevel": "A1",
          "partOfSpeech": "noun",
          "translation": "translation in ${nativeLanguage}",
          "exampleSentence": "Example sentence."
        }
      ]
    }
  ]
}`;

    // A long JSON answer is occasionally cut off or malformed; one more try
    // almost always succeeds and is cheaper than a failed path for the learner.
    for (let attempt = 1; ; attempt++) {
      const result = await this.withRetry(() =>
        this.geminiJson!.generateContent({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: 'application/json', responseSchema: GENERATED_PATH_RESPONSE_SCHEMA },
        }),
      );
      const raw = result.response.text().trim();
      const cleaned = raw.replace(/^```json\n?/, '').replace(/\n?```$/, '').trim();
      let json: unknown;
      try {
        json = JSON.parse(cleaned);
      } catch (err) {
        const message = (err as Error).message;
        const at = Number(/position (\d+)/.exec(message)?.[1] ?? -1);
        this.logger.warn(
          `Learning path JSON did not parse (attempt ${attempt}, ${raw.length} chars): ${message}` +
            (at >= 0 ? ` near "${cleaned.slice(Math.max(0, at - 80), at + 40)}"` : ''),
        );
        if (attempt < 2) continue;
        throw new ServiceUnavailableException('AI returned invalid JSON for learning path');
      }
      const parsed = GeneratedPathSchema.safeParse(json);
      if (parsed.success) return parsed.data;
      this.logger.error(`Zod validation failed for AI learning path (attempt ${attempt})`, parsed.error);
      if (attempt >= 2) throw new ServiceUnavailableException('AI returned malformed path data');
    }
  }

  /**
   * Reads a learner's measured signals and explains them back: what they do
   * well, what holds them back and what to do next, plus guidance for the
   * curriculum designer. Never decides numbers: the caller's plan does.
   */
  async analyzeLearner(input: {
    signals: unknown;
    plan: unknown;
    targetLanguage: string;
    nativeLanguage: string;
    /** App features the learner can open, by the names their app shows. */
    features: string[];
  }): Promise<LearnerInsightText> {
    this.ensureEnabled();
    const prompt = `You are a kind, experienced ${input.targetLanguage} teacher coaching one learner who uses a vocabulary app. Read their data and tell them, in ${input.nativeLanguage}, how they are doing and what to do next.

Voice: talk to the learner directly ("you"), warm, encouraging and honest, in plain everyday ${input.nativeLanguage}. No greeting, no sign-off, no jargon. Use one friendly form of address throughout (in Vietnamese always "bạn"). Write numbers as digits (90%, 15 days). No superlatives such as "excellent" unless the numbers are 85% or better. Never blame or scold. Only if daysSinceLastReview is 14 or more, welcome them back; otherwise do not mention a return. Praise only what the data supports.

How the data works:
- Accuracy = share of answers the learner remembered (0–1). byMode / byCefr / byPartOfSpeech only list groups with enough answers.
- retention.windowDays: the days the accuracy figures cover (recent weeks when there is enough data). retention.earlier: accuracy before that window. If overall is 15 points or more above earlier, the learner has clearly improved: say so with both numbers. If it is 15 points or more below, they are slipping lately: say so gently.
- vocabulary.dueNow: words waiting to be reviewed right now; backlogDays: how many days of their usual reviewing that is. If dueNow is 60 or more and backlogDays is 4 or more (or null), the pile of reviews is the main problem: the summary's change and the first next step are to clear it in Review, a little every day, before adding many new words.
- The app picks the exercise type for each word by itself (the learner cannot choose): "flashcard" flip cards for new or weak words; "reverse" see the meaning and pick or type the word; "type_answer" type the word from memory; "context" fill the word into a sentence; "listening" hear the word and recognise it; "shadowing" repeat it aloud. Harder types are only given once a word is fairly well known, so compare types with care. Never write these internal names; describe the exercise in words (e.g. "when you have to type the word yourself").
- weakWords: words they keep forgetting. recentOwnWords: words they added themselves (their interests). paths: their past learning paths and how many days a stage took.

Learner data (JSON):
${JSON.stringify(input.signals)}

The app already fixed the size and level of their next learning path (explain, never change):
${JSON.stringify(input.plan)}

Things the learner can do in the app (use exactly these names): ${input.features.join('; ')}.

Write:
- "summary": 2 sentences. How they are doing, then the single most useful change.
- "strengths": up to 3 short, specific points backed by numbers or words from the data. Under 75% is not a strength; if nothing is strong yet, praise effort that the data shows (regular study, finished stages, words added).
- "focusAreas": up to 3 items, each { "title": a few words, "detail": one sentence naming concrete examples (words, kind of exercise) }. Only real problems: something at 80% or better is not a problem. For a strong learner, use focus areas for the next challenge instead (harder words, speaking, listening, using words in sentences).
- "nextSteps": up to 3 concrete actions using the features above, most useful first, each tied to their data.
- "interestTopics": up to 5 short English topic phrases (e.g. "cooking", "football") that recentOwnWords clearly point to. Only from recentOwnWords, never from path goals; empty array if there are fewer than 3 own words or no clear theme.

Return a JSON object with exactly these keys: summary, strengths, focusAreas, nextSteps, interestTopics.`;

    const result = await this.withRetry(() => this.geminiJson!.generateContent(prompt));
    const cleaned = result.response.text().trim().replace(/^```json\n?/i, '').replace(/\n?```$/, '').trim();
    let json: unknown;
    try {
      json = JSON.parse(cleaned);
    } catch {
      throw new ServiceUnavailableException('AI returned invalid JSON for learner analysis');
    }
    const parsed = LearnerInsightSchema.safeParse(json);
    if (!parsed.success) {
      this.logger.error('Zod validation failed for learner analysis', parsed.error);
      throw new ServiceUnavailableException('AI returned malformed learner analysis');
    }
    return parsed.data;
  }

  async generateStageDialogue(
    terms: string[],
    targetLanguage: string,
    nativeLanguage: string,
    cefrLevel: string,
    stageTitle: string,
  ): Promise<DialogueLine[]> {
    this.ensureEnabled();

    const prompt = `You are a language teacher creating a contextual dialogue.
Generate a natural dialogue of 8–10 exchanges (turns) between two people (speaker A and B) in ${targetLanguage}.
CEFR level: ${cefrLevel}. Topic: "${stageTitle}".
The dialogue MUST naturally use ALL of these vocabulary words: ${terms.join(', ')}.
For each line return: speaker ("A" or "B"), text (in ${targetLanguage}), translation (in ${nativeLanguage}), vocabTerms (array of the vocabulary words from the list that appear in this line).
Return a JSON object with a single key "lines" containing the array of dialogue lines.`;

    const result = await this.withRetry(() => this.geminiJson!.generateContent(prompt));
    const raw = result.response.text().trim();
    const cleaned = raw.replace(/^```json\n?/i, '').replace(/\n?```$/, '').trim();

    let json: unknown;
    try {
      json = JSON.parse(cleaned);
    } catch {
      throw new Error('AI returned invalid JSON for dialogue');
    }

    // Accept both { lines: [...] } and bare array
    const arr = (json as any)?.lines ?? (Array.isArray(json) ? json : null);
    if (!arr) throw new Error('AI returned invalid JSON for dialogue');
    return DialogueSchema.parse(arr);
  }

  /**
   * Generate an optimal YouTube search query based on stage context.
   * Returns a single search query string that targets the right level + topic.
   */
  async generateVideoQuery(
    terms: string[],
    targetLanguage: string,
    stageTitle: string,
    cefrLevel: string,
  ): Promise<string> {
    this.ensureEnabled();

    const prompt = `You are an expert language learning content curator.
Generate ONE concise and highly-effective YouTube search query to find educational videos for language learners.

Context:
- Target language: ${targetLanguage}
- Vocabulary focus: ${terms.slice(0, 5).join(', ')}${terms.length > 5 ? ` + ${terms.length - 5} more` : ''}
- Stage topic: ${stageTitle}
- CEFR level: ${cefrLevel} (beginner=A1/A2, intermediate=B1/B2, advanced=C1/C2)

Requirements for the search query:
- Include the target language name
- Be specific to the topic and vocabulary
- Mention the proficiency level (e.g. "for beginners", "advanced")
- Optimize for educational content (avoid music videos, entertainment, etc.)
- Length: 6–12 words maximum
- Format: natural search query string, no quotes or special characters

Return ONLY the search query string, nothing else.`;

    const result = await this.withRetry(() => this.gemini!.generateContent(prompt));
    return result.response.text().trim();
  }

  /**
   * Rank YouTube video candidates by relevance to stage context.
   * Ensures AI only selects from provided candidates (no hallucination).
   * Returns top 3–5 videos with scores and reasoning.
   */
  async rankVideos(
    candidates: Array<{
      videoId: string;
      title: string;
      description: string;
      channelTitle: string;
      durationSeconds?: number;
    }>,
    context: {
      stageTitle: string;
      cefrLevel: string;
      terms: string[];
      targetLanguage: string;
    },
  ): Promise<RankedVideoResult[]> {
    this.ensureEnabled();

    if (candidates.length === 0) {
      return [];
    }

    const candidateList = candidates
      .map(
        (c, i) =>
          `${i + 1}. ID: ${c.videoId} | Title: "${c.title}" | Channel: ${c.channelTitle} | Duration: ${c.durationSeconds ? Math.round(c.durationSeconds / 60) + ' min' : 'unknown'} | Description: ${c.description.substring(0, 150)}...`,
      )
      .join('\n');

    const prompt = `You are an expert language education content curator.
Your task is to rank YouTube videos by their suitability for language learners.

STAGE CONTEXT:
- Topic: ${context.stageTitle}
- CEFR level: ${context.cefrLevel}
- Target vocabulary: ${context.terms.slice(0, 8).join(', ')}${context.terms.length > 8 ? ` + ${context.terms.length - 8} more` : ''}
- Target language: ${context.targetLanguage}

CANDIDATE VIDEOS (you MUST ONLY choose from these):
${candidateList}

RANKING CRITERIA:
1. Content appropriateness: Is the video relevant to the topic and vocabulary?
2. Level appropriateness: Is the video's difficulty suitable for ${context.cefrLevel}?
3. Pedagogical value: Is it educational for language learners, not entertainment-focused?
4. Video quality: Does it appear to be from a credible/professional channel?
5. Length: Prefer shorter videos (under 20 minutes for effective learning).

IMPORTANT:
- Return EXACTLY 3–5 top videos (most relevant first)
- Include ONLY video IDs from the candidate list above
- Each must include a brief reason why it's suitable (1–2 sentences)
- Score each from 0.0–1.0 based on relevance

Return ONLY a JSON array in this exact format:
[
  {
    "youtubeVideoId": "video_id_here",
    "relevanceScore": 0.95,
    "aiReason": "Clear explanation of why this video is suitable."
  }
]`;

    const result = await this.withRetry(() => this.geminiJson!.generateContent(prompt));
    const raw = result.response.text().trim();
    const cleaned = raw.replace(/^```json\n?/, '').replace(/\n?```$/, '').trim();

    let json: unknown;
    try {
      json = JSON.parse(cleaned);
    } catch {
      this.logger.error('Failed to parse AI video ranking response', { raw });
      return [];
    }

    try {
      const validated = RankedVideosSchema.parse(json);
      // Validate that all returned video IDs are from candidates
      const candidateIds = new Set(candidates.map((c) => c.videoId));
      return validated.filter((v) => candidateIds.has(v.youtubeVideoId));
    } catch (zodErr) {
      this.logger.error('Zod validation failed for video ranking', zodErr);
      return [];
    }
  }
}

/** Prompt lines that fit a path to one learner; empty when there is nothing to add. */
export function buildPersonalBlock(context?: LearningPathGenerationContext): string {
  if (!context) return '';
  const lines: string[] = [];
  if (context.reviewTerms?.length) {
    const perStage = spreadOverStages(context.reviewTerms, context.stageCount?.[0] ?? 5);
    lines.push(
      '- The learner keeps forgetting some words. Reuse each exactly as written, in the stage given, as one of that stage\'s words ' +
        '(they may be below the CEFR range; that is fine): ' +
        perStage.map((terms, i) => `stage ${i + 1}: ${JSON.stringify(terms)}`).join('; ') +
        '.',
    );
  }
  if (context.interestTopics?.length) {
    lines.push(
      `- The learner cares about: ${context.interestTopics.join(', ')}. ` +
        'Where it fits the goal, set example sentences and stage themes in these areas.',
    );
  }
  for (const g of context.guidance ?? []) lines.push(`- ${g}`);
  if (lines.length === 0) return '';
  return `\nPersonalization for this learner (follow it unless it conflicts with the rules above):\n${lines.join('\n')}\n`;
}

/** Deals words out round-robin over the stages, so recycled words are spaced out. */
export function spreadOverStages(terms: string[], stages: number): string[][] {
  const slots = Math.max(1, Math.min(stages, terms.length));
  const out: string[][] = Array.from({ length: slots }, () => []);
  terms.forEach((term, i) => out[i % slots].push(term));
  return out;
}
