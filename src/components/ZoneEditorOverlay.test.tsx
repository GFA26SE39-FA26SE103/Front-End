import { ApiError } from '../api/client';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ZoneEditorOverlay, ZoneLayer } from './ZoneEditorOverlay';

vi.mock('../api/floors', () => ({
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
  it('keeps adjacency before usage and deletion after save actions', () => {
    const onEditAdjacency = vi.fn();
    render(<ZoneEditorOverlay zones={[rectangleZone]} initialZoneId={rectangleZone.zoneId}
      saving={false} onSave={vi.fn()} onDelete={vi.fn()} onCancel={vi.fn()} onEditAdjacency={onEditAdjacency} />);
    const adjacency = screen.getByRole('button', { name: 'Adjacent zones' });
    const usage = screen.getByText('Usage');
    const save = screen.getByRole('button', { name: 'Save zone' });
    const remove = screen.getByRole('button', { name: 'Delete zone' });
    expect(adjacency.compareDocumentPosition(usage) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(usage.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(save.compareDocumentPosition(remove) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(adjacency);
    expect(onEditAdjacency).toHaveBeenCalledWith(rectangleZone.zoneId);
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
