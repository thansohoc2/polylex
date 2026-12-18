import { render, screen, within } from '@testing-library/react';
import { beforeAll, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import PronunciationBreakdown from './PronunciationBreakdown';

beforeAll(async () => {
  await i18n.changeLanguage('vi');
});

describe('PronunciationBreakdown', () => {
  it('shows each phoneme with its score and a Vietnamese tip for the weakest sound', () => {
    render(
      <PronunciationBreakdown
        assessment={{
          provider: 'azure',
          pronunciation: 71,
          accuracy: 62,
          fluency: 100,
          completeness: 100,
          prosody: null,
          words: [
            {
              word: 'think',
              accuracy: 62,
              errorType: 'Mispronunciation',
              phonemes: [
                { phoneme: 'θ', accuracy: 12 },
                { phoneme: 'ɪ', accuracy: 95 },
                { phoneme: 'ŋ', accuracy: 90 },
                { phoneme: 'k', accuracy: 88 },
              ],
            },
          ],
        }}
      />,
    );

    const sounds = screen.getByLabelText('Các âm của think');
    expect(within(sounds).getByTitle('/θ/ 12%')).toBeTruthy();
    expect(screen.getByText('Độ chuẩn')).toBeTruthy();
    expect(screen.getByText(/Đặt đầu lưỡi nhẹ giữa hai hàm răng/)).toBeTruthy();
    expect(screen.queryByText('Ngữ điệu')).toBeNull();
  });
});
