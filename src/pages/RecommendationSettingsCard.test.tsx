import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import RecommendationSettingsCard from './RecommendationSettingsCard';
import { loadAiSettings, saveAiSettings, testAiSettings } from '../api/recommendationSettings';

vi.mock('../api/recommendationSettings', () => ({
  loadAiSettings: vi.fn(), saveAiSettings: vi.fn(), testAiSettings: vi.fn(),
}));
const ai = { revision: 'r1', model: null, defaultModel: 'gpt-5-mini', reasoningEffort: null, keySource: 'default' as const,
  hasDefaultKey: true, models: { 'gpt-5-mini': ['low', 'medium', 'high'], 'gpt-4.1-mini': [] }, updatedAt: null };

describe('AI recommendation settings', () => {
  it('tests a masked replacement without persisting, clears it on save and can revert to server settings', async () => {
    vi.mocked(loadAiSettings).mockResolvedValue(ai);
    vi.mocked(testAiSettings).mockResolvedValue(undefined);
    vi.mocked(saveAiSettings).mockResolvedValueOnce({ ...ai, keySource: 'custom', revision: 'r2' })
      .mockResolvedValueOnce(ai);
    render(<RecommendationSettingsCard />);
    await screen.findByText('••••••');
    expect(screen.queryByText(/server default|reasoning effort/i)).toBeNull();
    expect(screen.getByLabelText('Model')).toHaveValue('gpt-5-mini');
    await userEvent.click(screen.getByText('Change key'));
    const input = screen.getByLabelText('New API key');
    expect(input).toHaveAttribute('type', 'password');
    expect(input).toHaveValue('');
    await userEvent.type(input, 'example-test');
    await userEvent.click(screen.getByText('Test connection'));
    expect(testAiSettings).toHaveBeenCalledWith({ apiKey: 'example-test', model: null, reasoningEffort: null, revision: 'r1', useDefaultKey: false });
    expect(saveAiSettings).not.toHaveBeenCalled();
    await userEvent.click(screen.getByText('Save AI settings'));
    await screen.findByText('Reset key');
    expect(screen.queryByLabelText('New API key')).toBeNull();
    await userEvent.click(screen.getByText('Reset key'));
    await userEvent.click(screen.getByText('Save AI settings'));
    expect(saveAiSettings).toHaveBeenLastCalledWith({ revision: 'r2', model: null, reasoningEffort: null, useDefaultKey: true });
  });

  it('clears unsupported effort and displays a failed check', async () => {
    vi.mocked(loadAiSettings).mockResolvedValue({ ...ai, reasoningEffort: 'high' });
    vi.mocked(testAiSettings).mockRejectedValue(new Error('Check your access to this model.'));
    render(<RecommendationSettingsCard />);
    await userEvent.selectOptions(await screen.findByLabelText('Model'), 'gpt-4.1-mini');
    await userEvent.click(screen.getByText('Test connection'));
    expect(testAiSettings).toHaveBeenLastCalledWith(expect.objectContaining({ model: 'gpt-4.1-mini', reasoningEffort: null }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Check your access');
  });
});
