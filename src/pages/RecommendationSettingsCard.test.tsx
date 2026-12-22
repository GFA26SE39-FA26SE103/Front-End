import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import RecommendationSettingsCard from './RecommendationSettingsCard';
import { loadTextModels, loadAiSettings, saveAiSettings, testAiSettings } from '../api/recommendationSettings';

vi.mock('../api/recommendationSettings', () => ({
  loadTextModels: vi.fn(async () => ['gpt-5-mini', 'gpt-4.1-mini']), loadAiSettings: vi.fn(), saveAiSettings: vi.fn(), testAiSettings: vi.fn(),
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
    await screen.findByText('Use server key');
    expect(screen.queryByLabelText('New API key')).toBeNull();
    await userEvent.click(screen.getByText('Use server key'));
    await userEvent.click(screen.getByText('Save AI settings'));
    expect(saveAiSettings).toHaveBeenLastCalledWith({ revision: 'r2', model: null, reasoningEffort: null, useDefaultKey: true });
  });

  it('loads a candidate key only on request and searches text models with the keyboard', async () => {
    vi.mocked(loadAiSettings).mockResolvedValue(ai);
    vi.mocked(loadTextModels).mockClear().mockResolvedValueOnce(['gpt-5-mini']).mockResolvedValueOnce(['gpt-6.2-sol', 'gpt-6.2-sol-healthcare']);
    render(<RecommendationSettingsCard />);
    await userEvent.click(await screen.findByText('Change key'));
    await userEvent.type(screen.getByLabelText('New API key'), 'fake-key-2');
    expect(loadTextModels).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByText('Load models'));
    expect(loadTextModels).toHaveBeenLastCalledWith('fake-key-2', false, expect.any(AbortSignal));
    const model = screen.getByLabelText('Model');
    await userEvent.type(model, 'SOL');
    expect(screen.getAllByRole('option')).toHaveLength(1);
    await userEvent.keyboard('{Enter}');
    expect(model).toHaveValue('gpt-6.2-sol');
  });

  it('suggests the seven supported models in order without changing a saved model outside the shortlist', async () => {
    vi.mocked(loadAiSettings).mockResolvedValue({ ...ai, model: 'gpt-5.1' });
    vi.mocked(loadTextModels).mockResolvedValueOnce([
      'gpt-6.2-sol-healthcare', 'gpt-6.3-astra-healthcare', 'gpt-6.1-terra-2026-01-01',
      'gpt-4o-mini', 'gpt-4o', 'gpt-5.4-mini', 'gpt-4.1', 'gpt-4.1-mini', 'gpt-5-mini', 'gpt-6-luna', 'gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.1-terra',
    ]);
    render(<RecommendationSettingsCard />);
    const model = await screen.findByLabelText('Model');
    expect(model).toHaveValue('gpt-5.1');
    await userEvent.click(model);
    expect((await screen.findAllByRole('option')).map(o => o.textContent)).toEqual([
      'gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna',
      'gpt-5-mini', 'gpt-4.1-mini', 'gpt-4o-mini',
    ]);
    await userEvent.keyboard('{Escape}');
    expect(model).toHaveValue('gpt-5.1');
    expect(screen.getByText('Save AI settings')).toBeDisabled();
  });

  it('only suggests models accessible to the key, including older generations', async () => {
    vi.mocked(loadAiSettings).mockResolvedValue(ai);
    vi.mocked(loadTextModels).mockResolvedValueOnce(['gpt-4o-mini', 'gpt-6.2-sol', 'gpt-5-mini', 'gpt-5-mini']);
    render(<RecommendationSettingsCard />);
    await userEvent.click(await screen.findByLabelText('Model'));
    expect((await screen.findAllByRole('option')).map(o => o.textContent)).toEqual([
      'gpt-6.2-sol', 'gpt-5-mini', 'gpt-4o-mini',
    ]);
  });

  it('retains the current selection if OpenAI is unavailable', async () => {
    vi.mocked(loadAiSettings).mockResolvedValue({ ...ai, model: 'gpt-5.1' });
    vi.mocked(loadTextModels).mockRejectedValueOnce(new Error('Could not load models.'));
    render(<RecommendationSettingsCard />);
    await screen.findByText('Retry');
    expect(screen.getByLabelText('Model')).toHaveValue('gpt-5.1');
    expect(screen.getByText('Test connection')).toBeEnabled();
  });

  it('clears unsupported effort and displays a failed check', async () => {
    vi.mocked(loadAiSettings).mockResolvedValue({ ...ai, reasoningEffort: 'high' });
    vi.mocked(testAiSettings).mockRejectedValue(new Error('Check your access to this model.'));
    render(<RecommendationSettingsCard />);
    await userEvent.click(await screen.findByLabelText('Model'));
    await userEvent.click(await screen.findByRole('option', { name: 'gpt-4.1-mini' }));
    await userEvent.click(screen.getByText('Test connection'));
    expect(testAiSettings).toHaveBeenLastCalledWith(expect.objectContaining({ model: 'gpt-4.1-mini', reasoningEffort: null }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Check your access');
  });
});
