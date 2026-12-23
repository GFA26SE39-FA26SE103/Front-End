import { listZoneAdjacency } from '../api/floors';
import { ApiError } from '../api/client';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ZoneEditorOverlay, ZoneLayer } from './ZoneEditorOverlay';

vi.mock('../api/floors', () => ({
  listZoneAdjacency: vi.fn().mockResolvedValue([]),
  getZoneUsage: vi.fn().mockResolvedValue({ dependencies: [], monitoring: null, recentStaffNames: [] }),
}));

const rectangleZone = {
  zoneId: 'zone-rectangle', floorId: 'floor-1', code: 'PRODUCE', name: 'Produce', zoneType: 'AISLES',
  mapPolygon: [{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.1 }, { x: 0.5, y: 0.5 }, { x: 0.1, y: 0.5 }],
  colorHex: '#22C55E', minStaff: 2, status: 'ACTIVE', updatedAt: '2026-10-03T00:00:00Z',
};

const polygonZone = {
  ...rectangleZone,
  zoneId: 'zone-polygon',
  code: 'BAKERY',
  name: 'Bakery',
  mapPolygon: [{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.1 }, { x: 0.3, y: 0.5 }],
};

const rect = {
  left: 100,
  top: 50,
  width: 800,
  height: 400,
  right: 900,
  bottom: 450,
  x: 100,
  y: 50,
  toJSON: () => ({}),
};

const renderEditor = (zones: typeof rectangleZone[] = []) => {
  const onSave = vi.fn().mockResolvedValue(undefined);
  const onDelete = vi.fn().mockResolvedValue(undefined);
  const onCancel = vi.fn();
  render(<ZoneEditorOverlay zones={zones} saving={false} onSave={onSave} onDelete={onDelete} onCancel={onCancel} />);
  const layer = screen.getByTestId('zone-drawing-layer');
  vi.spyOn(layer, 'getBoundingClientRect').mockReturnValue(rect);
  return { layer, onSave, onDelete, onCancel };
};

describe('ZoneEditorOverlay', () => {
  it('locks zone fields and color controls while saving without losing the draft', () => {
    const props = { zones: [rectangleZone], initialZoneId: rectangleZone.zoneId, onSave: vi.fn(), onDelete: vi.fn(), onCancel: vi.fn() };
    const { rerender } = render(<ZoneEditorOverlay {...props} saving={false} />);
    fireEvent.change(screen.getByLabelText('Zone name'), { target: { value: 'Current draft' } });
    fireEvent.click(screen.getByText('Appearance & area'));
    rerender(<ZoneEditorOverlay {...props} saving />);
    for (const label of ['Zone name', 'Zone type', 'Zone area (m²)', 'Custom zone color']) expect(screen.getByLabelText(label)).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Green' })).toBeDisabled();
    rerender(<ZoneEditorOverlay {...props} saving={false} />);
    expect(screen.getByLabelText('Zone name')).toBeEnabled();
    expect(screen.getByLabelText('Zone name')).toHaveValue('Current draft');
  });

  it('keeps the saved zone selected and reloads its form for another update', async () => {
    const saved = { ...rectangleZone, name: 'Saved produce', zoneType: 'STORE_AISLE', areaM2: 42 };
    const onSave = vi.fn().mockResolvedValue(saved);
    render(<ZoneEditorOverlay zones={[rectangleZone]} initialZoneId={rectangleZone.zoneId}
      saving={false} onSave={onSave} onDelete={vi.fn()} onCancel={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Save zone' }));
    await waitFor(() => expect(screen.getByLabelText('Zone name')).toHaveValue('Saved produce'));
    expect(screen.getByLabelText('Zone type')).toHaveValue('STORE_AISLE');
    await userEvent.click(screen.getByText('Appearance & area'));
    expect(screen.getByLabelText('Zone area (m²)')).toHaveValue('42');
    expect(screen.getByRole('button', { name: 'Delete zone' })).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText('Zone name'));
    await userEvent.type(screen.getByLabelText('Zone name'), 'Second update');
    await userEvent.click(screen.getByRole('button', { name: 'Save zone' }));
    expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ zoneId: rectangleZone.zoneId, name: 'Second update' }));
  });

  beforeEach(() => vi.mocked(listZoneAdjacency).mockReset().mockResolvedValue([]));
  it('keeps adjacency inline, stages changes and includes them in Save zone', async () => {
    const onSave = vi.fn();
    render(<ZoneEditorOverlay zones={[rectangleZone, polygonZone]} initialZoneId={rectangleZone.zoneId}
      adjacency={{ floorId: rectangleZone.floorId, mapWidth: 1200, mapHeight: 800 }}
      saving={false} onSave={onSave} onDelete={vi.fn()} onCancel={vi.fn()} />);
    const adjacency = screen.getByText('Adjacent zones');
    const usage = screen.getByText('Usage');
    const save = screen.getByRole('button', { name: 'Save zone' });
    expect(adjacency.compareDocumentPosition(usage) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(save.compareDocumentPosition(screen.getByRole('button', { name: 'Delete zone' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(adjacency);
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(screen.getByRole('checkbox', { name: 'Bakery' }));
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.click(save);
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ adjacentZoneIds: [polygonZone.zoneId] })));
  });

  it('suggests nearby zones first without selecting them and Cancel does not save', async () => {
    const onSave = vi.fn(); const onCancel = vi.fn();
    const far = { ...polygonZone, zoneId: 'far', name: 'Far zone', mapPolygon: [{x:.9,y:.9},{x:1,y:.9},{x:1,y:1},{x:.9,y:1}] };
    const otherFloor = { ...polygonZone, zoneId: 'other-floor', floorId: 'floor-2' };
    render(<ZoneEditorOverlay zones={[far, rectangleZone, polygonZone, otherFloor]} initialZoneId={rectangleZone.zoneId}
      adjacency={{ floorId: rectangleZone.floorId, mapWidth: 1200, mapHeight: 800 }}
      saving={false} onSave={onSave} onDelete={vi.fn()} onCancel={onCancel} />);
    fireEvent.click(screen.getByText('Adjacent zones'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save zone' })).toBeEnabled());
    const choices = screen.getAllByRole('checkbox');
    expect(choices).toHaveLength(2);
    expect(choices[0]).toHaveAccessibleName('Bakery');
    expect(choices.every(choice => !(choice as HTMLInputElement).checked)).toBe(true);
    fireEvent.click(choices[0]);
    fireEvent.change(screen.getByLabelText('Zone name'), { target: { value: 'Unsaved name' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledOnce(); expect(onSave).not.toHaveBeenCalled();
  });

  it('blocks Save zone after adjacency load fails and supports retry', async () => {
    vi.mocked(listZoneAdjacency).mockRejectedValueOnce(new Error('Cannot load links'));
    render(<ZoneEditorOverlay zones={[rectangleZone]} initialZoneId={rectangleZone.zoneId}
      adjacency={{ floorId: rectangleZone.floorId, mapWidth: 1, mapHeight: 1 }}
      saving={false} onSave={vi.fn()} onDelete={vi.fn()} onCancel={vi.fn()} />);
    fireEvent.click(screen.getByText('Adjacent zones'));
    await screen.findByText('Cannot load links');
    expect(screen.getByRole('button', { name: 'Save zone' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Retry adjacency' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save zone' })).toBeEnabled());
  });

  it('shows only hovered or selected names in compact Admin mode', () => {
    render(<ZoneEditorOverlay compact zones={[rectangleZone, polygonZone]} saving={false}
      onSave={vi.fn()} onDelete={vi.fn()} onCancel={vi.fn()} />);
    const produce = screen.getByTestId('zone-label-zone-rectangle');
    const bakery = screen.getByTestId('zone-label-zone-polygon');
    expect(produce).not.toBeVisible(); expect(bakery).not.toBeVisible();
    const polygon = screen.getByRole('button', { name: 'Edit zone Produce' });
    fireEvent.pointerEnter(polygon); expect(produce).toBeVisible();
    fireEvent.pointerLeave(polygon); expect(produce).not.toBeVisible();
    fireEvent.click(polygon); expect(produce).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
    fireEvent.pointerEnter(screen.getByRole('button', { name: 'Edit zone Bakery' }));
    expect(bakery).toBeVisible(); expect(produce).not.toBeVisible();
    fireEvent.pointerLeave(screen.getByRole('button', { name: 'Edit zone Bakery' }));
    expect(produce).toBeVisible(); expect(bakery).not.toBeVisible();
  });

  it('follows sidebar selection changes without retaining the first zone', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const onSelectZone = vi.fn();
    const props = { zones: [rectangleZone, polygonZone], saving: false, onSave,
      onSelectZone, onDelete: vi.fn(), onCancel: vi.fn() };
    const { rerender } = render(<ZoneEditorOverlay {...props} initialZoneId={rectangleZone.zoneId} />);
    expect(screen.getByLabelText('Zone name')).toHaveValue('Produce');
    rerender(<ZoneEditorOverlay {...props} initialZoneId={polygonZone.zoneId} />);
    expect(screen.getByLabelText('Zone name')).toHaveValue('Bakery');
    await userEvent.click(screen.getByRole('button', { name: 'Save zone' }));
    expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ zoneId: polygonZone.zoneId }));
    rerender(<ZoneEditorOverlay {...props} initialZoneId={rectangleZone.zoneId} />);
    expect(screen.getByLabelText('Zone name')).toHaveValue('Produce');
    expect(onSelectZone.mock.calls.map(call => call[0])).toEqual([
      rectangleZone.zoneId, polygonZone.zoneId, rectangleZone.zoneId,
    ]);
  });

  it('draws a rectangle by dragging, names and colors it, then saves four normalized points', async () => {
    const user = userEvent.setup();
    const { layer, onSave } = renderEditor();
    expect(screen.queryByRole('toolbar', { name: 'Zone drawing tools' })).not.toBeInTheDocument();

    fireEvent.pointerDown(layer, { pointerId: 7, clientX: 180, clientY: 90 });
    fireEvent.pointerMove(layer, { pointerId: 7, clientX: 500, clientY: 250 });
    fireEvent.pointerUp(layer, { pointerId: 7, clientX: 500, clientY: 250 });
    await user.type(screen.getByLabelText('Zone name'), 'Produce');
    await user.selectOptions(screen.getByLabelText('Zone type'), 'Store Aisle');
    expect(screen.getByText('Appearance & area').closest('details')).not.toHaveAttribute('open');
    await user.click(screen.getByText('Appearance & area'));
    await user.click(screen.getByRole('button', { name: 'Green' }));
    await user.click(screen.getByRole('button', { name: 'Save zone' }));

    expect(onSave).toHaveBeenCalledWith({
      zoneId: undefined,
      name: 'Produce',
      zoneType: 'STORE_AISLE',
      colorHex: '#22C55E',
      mapPolygon: [
        { x: 0.1, y: 0.1 },
        { x: 0.5, y: 0.1 },
        { x: 0.5, y: 0.5 },
        { x: 0.1, y: 0.5 },
      ],
    });
  });

  it('removes the Rectangle tool switch and saves a measured area only after editing it', async () => {
    const user = userEvent.setup();
    const { onSave } = renderEditor([rectangleZone]);
    expect(screen.queryByRole('button', { name: 'Rectangle' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Polygon' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Edit zone Produce' }));
    await user.click(screen.getByText('Appearance & area'));
    const area = screen.getByLabelText('Zone area (m²)');
    await user.type(area, '0');
    await user.click(screen.getByRole('button', { name: 'Save zone' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Zone area must be greater than zero.');
    expect(onSave).not.toHaveBeenCalled();
    await user.clear(area);
    await user.type(area, '5,25');
    await user.click(screen.getByRole('button', { name: 'Save zone' }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ zoneId: rectangleZone.zoneId, areaM2: 5.25 }));
  });

  it('renders the tools in a draggable floating widget', () => {
    const { layer } = renderEditor();
    fireEvent.pointerDown(layer, { pointerId: 7, clientX: 180, clientY: 90 });
    fireEvent.pointerMove(layer, { pointerId: 7, clientX: 500, clientY: 250 });
    fireEvent.pointerUp(layer, { pointerId: 7, clientX: 500, clientY: 250 });
    const toolbar = screen.getByRole('toolbar', { name: 'Zone drawing tools' });
    const handle = screen.getByRole('button', { name: 'Move zone toolbar' });
    vi.spyOn(toolbar, 'getBoundingClientRect').mockReturnValue({ ...rect, left: 116, top: 66, width: 290, height: 280, right: 406, bottom: 346 });
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });

    fireEvent.pointerDown(handle, { pointerId: 9, clientX: 120, clientY: 70 });
    fireEvent.pointerMove(handle, { pointerId: 9, clientX: 820, clientY: 120 });
    fireEvent.pointerUp(handle, { pointerId: 9, clientX: 820, clientY: 120 });

    expect(toolbar).toHaveStyle({ position: 'fixed', left: '716px', top: '66px' });
    expect(screen.queryByText(/drag on empty space/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Move' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Resize' })).not.toBeInTheDocument();
  });

  it('moves the entire selected zone by dragging its filled area with the Edit tool', async () => {
    const user = userEvent.setup();
    const { onSave } = renderEditor([rectangleZone]);
    const zone = screen.getByRole('button', { name: 'Edit zone Produce' });

    fireEvent.pointerDown(zone, { pointerId: 3, clientX: 180, clientY: 90 });
    fireEvent.pointerMove(zone, { pointerId: 3, clientX: 260, clientY: 130 });
    fireEvent.pointerUp(zone, { pointerId: 3, clientX: 260, clientY: 130 });
    await user.click(screen.getByRole('button', { name: 'Save zone' }));

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      zoneId: 'zone-rectangle',
      mapPolygon: [{ x: 0.2, y: 0.2 }, { x: 0.6, y: 0.2 }, { x: 0.6, y: 0.6 }, { x: 0.2, y: 0.6 }],
    }));
  });

  it('resizes a rectangle from a corner while preserving rectangular geometry', async () => {
    const user = userEvent.setup();
    const { onSave } = renderEditor([rectangleZone]);
    await user.click(screen.getByRole('button', { name: 'Edit zone Produce' }));
    const corner = screen.getByRole('button', { name: 'Resize point 1' });

    fireEvent.pointerDown(corner, { pointerId: 4, clientX: 180, clientY: 90 });
    fireEvent.pointerMove(corner, { pointerId: 4, clientX: 260, clientY: 130 });
    fireEvent.pointerUp(corner, { pointerId: 4, clientX: 260, clientY: 130 });
    await user.click(screen.getByRole('button', { name: 'Save zone' }));

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      mapPolygon: [{ x: 0.2, y: 0.2 }, { x: 0.5, y: 0.2 }, { x: 0.5, y: 0.5 }, { x: 0.2, y: 0.5 }],
    }));
  });

  it('normalizes a legacy polygon to its bounding rectangle when edited', async () => {
    const user = userEvent.setup();
    const { onSave } = renderEditor([polygonZone]);
    await user.click(screen.getByRole('button', { name: 'Edit zone Bakery' }));
    await user.click(screen.getByRole('button', { name: 'Save zone' }));

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      mapPolygon: [{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.1 }, { x: 0.5, y: 0.5 }, { x: 0.1, y: 0.5 }],
    }));
  });

  it('requires confirmation before deleting a selected zone', async () => {
    const user = userEvent.setup();
    const { onDelete } = renderEditor([rectangleZone]);
    await user.click(screen.getByRole('button', { name: 'Edit zone Produce' }));
    await user.click(screen.getByRole('button', { name: 'Delete zone' }));
    expect(onDelete).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Delete permanently' }));
    expect(onDelete).toHaveBeenCalledWith('zone-rectangle');
  });

  it('keeps a resize handle mounted during rapid movement and stops when pointer capture is lost', async () => {
    const user = userEvent.setup();
    const { onSave } = renderEditor([rectangleZone]);
    await user.click(screen.getByRole('button', { name: 'Edit zone Produce' }));
    const corner = screen.getByRole('button', { name: 'Resize point 1' });

    fireEvent.pointerDown(corner, { pointerId: 8, clientX: 180, clientY: 90 });
    fireEvent.pointerMove(corner, { pointerId: 8, clientX: 260, clientY: 130 });
    expect(screen.getByRole('button', { name: 'Resize point 1' })).toBe(corner);

    fireEvent.lostPointerCapture(corner, { pointerId: 8 });
    fireEvent.pointerMove(corner, { pointerId: 8, clientX: 340, clientY: 170 });
    await user.click(screen.getByRole('button', { name: 'Save zone' }));

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      mapPolygon: [{ x: 0.2, y: 0.2 }, { x: 0.5, y: 0.2 }, { x: 0.5, y: 0.5 }, { x: 0.2, y: 0.5 }],
    }));
  });

  it('shows each saved zone name at the center of its geometry', () => {
    renderEditor([rectangleZone]);

    const label = screen.getByTestId('zone-label-zone-rectangle');
    expect(label).toHaveTextContent('Produce');
    expect(label).toHaveStyle({ left: '30%', top: '30%' });
  });
});


describe('ZoneLayer selection', () => {
  it('opens the same zone from its polygon and name, including keyboard selection', async () => {
    const onSelectZone = vi.fn();
    const user = userEvent.setup();
    render(<ZoneLayer zones={[rectangleZone]} onSelectZone={onSelectZone} />);
    await user.click(screen.getByRole('button', { name: 'Edit zone Produce' }));
    await user.click(screen.getByRole('button', { name: /^Produce$/ }));
    fireEvent.keyDown(screen.getByRole('button', { name: /^Produce$/ }), { key: 'Enter' });
    expect(onSelectZone.mock.calls).toEqual([['zone-rectangle'], ['zone-rectangle'], ['zone-rectangle']]);
  });
});


describe('Zone usage disclosure', () => {
  it('keeps usage collapsed until deletion is blocked by dependencies', async () => {
    const user = userEvent.setup();
    const { onDelete } = renderEditor([rectangleZone]);
    await user.click(screen.getByRole('button', { name: 'Edit zone Produce' }));
    const disclosure = screen.getByText('Usage').closest('details');
    expect(disclosure).not.toHaveAttribute('open');
    expect(screen.queryByRole('region', { name: 'Zone usage' })).not.toBeInTheDocument();
    onDelete.mockRejectedValueOnce(new ApiError(409, 'ZONE_IN_USE', 'This zone has linked records.'));
    await user.click(screen.getByRole('button', { name: 'Delete zone' }));
    await user.click(screen.getByRole('button', { name: 'Delete permanently' }));
    expect(disclosure).toHaveAttribute('open');
    expect(screen.getByRole('alert')).toHaveTextContent('This zone has linked records.');
    expect(await screen.findByRole('region', { name: 'Zone usage' })).toBeInTheDocument();
  });
});
