import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { getCrowdHeatmapSettings, updateCrowdHeatmapSettings } from '../api/crowdHeatmap';
import CrowdHeatmapSettingsCard from './CrowdHeatmapSettingsCard';

vi.mock('../api/crowdHeatmap', () => ({ getCrowdHeatmapSettings: vi.fn(), updateCrowdHeatmapSettings: vi.fn() }));
const values = { windowSeconds: 60, mediumDensity: 0.25, highDensity: 0.5, veryHighDensity: 1 };
beforeEach(() => { vi.mocked(updateCrowdHeatmapSettings).mockReset(); });

it('saves the averaging time and colour levels', async () => {
  vi.mocked(getCrowdHeatmapSettings).mockResolvedValue({ values, updatedAt: 'v1' });
  vi.mocked(updateCrowdHeatmapSettings).mockResolvedValue({ values: { ...values, windowSeconds: 30 }, updatedAt: 'v2' });
  render(<CrowdHeatmapSettingsCard />);
  const time = await screen.findByLabelText('Averaging time (seconds)');
  expect(time).toHaveValue(60);
  expect(screen.getByRole('button', { name: 'Save heatmap' })).toBeDisabled();
  await userEvent.clear(time);
  expect(screen.getByRole('button', { name: 'Save heatmap' })).toBeDisabled();
  await userEvent.type(time, '30');
  await userEvent.click(screen.getByRole('button', { name: 'Save heatmap' }));
  expect(updateCrowdHeatmapSettings).toHaveBeenCalledWith({ ...values, windowSeconds: 30, expectedUpdatedAt: 'v1' });
  expect(await screen.findByRole('status')).toHaveTextContent('Heatmap settings saved.');
});

it('keeps the edits and shows the server reason when a save is refused', async () => {
  vi.mocked(getCrowdHeatmapSettings).mockResolvedValue({ values, updatedAt: 'v1' });
  vi.mocked(updateCrowdHeatmapSettings).mockRejectedValue(new Error('Densities must increase.'));
  render(<CrowdHeatmapSettingsCard />);
  const high = await screen.findByLabelText('High from (people/m²)');
  await userEvent.clear(high); await userEvent.type(high, '3');
  await userEvent.click(screen.getByRole('button', { name: 'Save heatmap' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Densities must increase.');
  expect(high).toHaveValue(3);
});

it('shows empty fields instead of invented values when nothing is saved', async () => {
  vi.mocked(getCrowdHeatmapSettings).mockResolvedValue({ values: null, updatedAt: null });
  render(<CrowdHeatmapSettingsCard />);
  expect(await screen.findByText('Not configured')).toBeVisible();
  expect(screen.getByLabelText('Averaging time (seconds)')).toHaveValue(null);
});
