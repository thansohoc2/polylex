/**
 * generate-gym-audio.ts
 *
 * Records every pronunciation-gym word with Gemini TTS and saves it as a small
 * MP3 under public/audio/gym/. The word list is fixed, so the audio ships with
 * the app: it plays instantly, works offline and costs nothing per listen.
 *
 * Each take is checked by transcribing it with the local Whisper service; a
 * take Whisper hears as a different word (ship vs sheep) is recorded again.
 *
 * Usage (from apps/frontend):
 *   GEMINI_API_KEY=… npm run generate:gym-audio            # only missing words
 *   GEMINI_API_KEY=… npm run generate:gym-audio -- --force # re-record all
 *
 * Optional env: GEMINI_TTS_MODEL, GEMINI_TTS_VOICE, WHISPER_STT_URL
 * (set WHISPER_STT_URL="" to skip the check). Needs ffmpeg on PATH.
 */

import { execFileSync } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { gymWords, gymAudioFile } from '../src/utils/pronunciation-gym';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '../public/audio/gym');

const API_KEY = process.env.GEMINI_API_KEY ?? '';
const MODEL = process.env.GEMINI_TTS_MODEL ?? 'gemini-3.8-flash-tts';
const VOICE = process.env.GEMINI_TTS_VOICE ?? 'Kore';
const WHISPER_URL = process.env.WHISPER_STT_URL ?? 'http://localhost:9000';
const MAX_TAKES = 4;
const MIN_SECONDS = 0.3;
const force = process.argv.includes('--force');

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function synthesize(word: string): Promise<Buffer> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': API_KEY },
      body: JSON.stringify({
        // Only the word itself: any instruction text gets read aloud too.
        contents: [{ parts: [{ text: `${word}.` }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE } } },
        },
      }),
    });
    if (res.status === 429 || res.status >= 500) {
      if (attempt >= 6) throw new Error(`Gemini ${res.status} after ${attempt} attempts`);
      await sleep(2000 * attempt);
      continue;
    }
    if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const json = (await res.json()) as {
      candidates?: { content?: { parts?: { inlineData?: { mimeType: string; data: string } }[] } }[];
    };
    const inline = json.candidates?.[0]?.content?.parts?.[0]?.inlineData;
    if (!inline) throw new Error('Gemini returned no audio');
    const audio = Buffer.from(inline.data, 'base64');
    // Older models return raw 24 kHz 16-bit PCM; newer ones a WAV file.
    return inline.mimeType.includes('wav') ? audio : wrapPcm(audio, 24000);
  }
}

function wrapPcm(pcm: Buffer, sampleRate: number): Buffer {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

async function transcribe(wav: Buffer): Promise<string | null> {
  if (!WHISPER_URL) return null;
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`${WHISPER_URL}/transcribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ audioBase64: wav.toString('base64'), languageCode: 'en', audioMimeType: 'audio/wav' }),
    });
    if (res.ok) return ((await res.json()) as { transcript?: string }).transcript ?? '';
    // The local Whisper service fails now and then under concurrent requests.
    if (res.status < 500 || attempt >= 3) throw new Error(`Whisper ${res.status}`);
    await sleep(1000 * attempt);
  }
}

// Whisper writes some words as digits ("three" → "3.").
const DIGITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
// Words Whisper spells another way though the take is right. In American
// English "berry" and "Barry" sound the same (the drill only needs the b), and
// Whisper hears a lone "thank" as its stock phrase "Thank you" even in a 0.4 s
// take, far too short to hold a second word.
const SAME_SOUND: Record<string, string[]> = { berry: ['barry'], thank: ['thank you'] };
const heardAs = (word: string, transcript: string) =>
  [word, ...(SAME_SOUND[word] ?? [])].some((w) => normalize(w) === normalize(transcript));

const normalize = (s: string) =>
  s
    .toLowerCase()
    .replace(/\b(10|[0-9])\b/g, (d) => DIGITS[Number(d)])
    .replace(/[^a-z']/g, '');

function seconds(file: string): number {
  const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]);
  return Number(out.toString().trim());
}

/** Trim silence, even out loudness, pad a little so phones don't clip the start. */
function toMp3(wavFile: string, mp3File: string) {
  execFileSync('ffmpeg', [
    '-y', '-loglevel', 'error', '-i', wavFile,
    '-af',
    'silenceremove=start_periods=1:start_threshold=-45dB:stop_periods=-1:stop_threshold=-45dB:stop_duration=0.15,' +
      'loudnorm=I=-16:TP=-1.5:LRA=11,adelay=120:all=1,apad=pad_dur=0.2',
    '-ar', '24000', '-ac', '1', '-codec:a', 'libmp3lame', '-b:a', '48k', mp3File,
  ]);
}

async function main() {
  if (!API_KEY) throw new Error('Set GEMINI_API_KEY');
  mkdirSync(OUT_DIR, { recursive: true });
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'gym-audio-'));
  const failed: string[] = [];
  const words = gymWords();
  try {
    for (const word of words) {
      const target = path.join(OUT_DIR, gymAudioFile(word));
      if (!force && existsSync(target)) continue;
      let accepted: string | null = null;
      let heard = '';
      for (let take = 1; take <= MAX_TAKES && !accepted; take++) {
        const wavFile = path.join(tmp, `${take}.wav`);
        writeFileSync(wavFile, await synthesize(word));
        if (seconds(wavFile) < MIN_SECONDS) {
          heard = '(too short)';
          continue;
        }
        const transcript = await transcribe(readFileSync(wavFile));
        heard = transcript ?? '';
        if (transcript === null || heardAs(word, transcript)) accepted = wavFile;
      }
      if (!accepted) {
        failed.push(`${word} (last take heard as "${heard}")`);
        console.warn(`✗ ${word}: heard "${heard}"`);
        continue;
      }
      toMp3(accepted, target);
      console.log(`✓ ${word}`);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  console.log(`\n${words.length - failed.length}/${words.length} words ready in public/audio/gym`);
  if (failed.length) {
    console.log(`Needs a listen or a re-run:\n  ${failed.join('\n  ')}`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
