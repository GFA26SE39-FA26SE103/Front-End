import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { createIncidentType, listIncidentTypes, updateIncidentType, type IncidentType } from '../api/monitoring';
import type { OperationalEventType } from '../api/operationalEventTypes';
import { getFallDetection, setFallDetectionParameters } from '../api/monitoringRuntime';
import { listSlaPolicies } from '../api/slaPolicies';
import IncidentTypes from './IncidentTypes';

// Freshness has its own transport/snapshot suite; these tests own exact CRUD request sequences.
vi.mock('../realtime/ConfigFreshnessNotice', () => ({ ConfigFreshnessNotice: () => null }));

vi.mock('../api/monitoring', () => ({
  createIncidentType: vi.fn(),
  listIncidentTypes: vi.fn(),
  updateIncidentType: vi.fn(),
}));
vi.mock('../api/slaPolicies', () => ({ listSlaPolicies: vi.fn() }));
vi.mock('../api/monitoringRuntime', () => ({ getFallDetection: vi.fn(), setFallDetectionParameters: vi.fn() }));

const type: IncidentType = {
  incidentTypeId: 'checkout', code: 'CHECKOUT_CAPACITY_ISSUE', name: 'Checkout Capacity Issue',
  description: null, sourceType: 'AI_DETECTED', measurementType: 'CHECKOUT_CAPACITY',
  status: 'ACTIVE', supported: false, thresholdUnit: null, defaultWarningThreshold: null,
  defaultCriticalThreshold: null, unsupportedReason: null, requiresBeforePhoto: false,
};
const staffType: IncidentType = {
  ...type, incidentTypeId: 'other', name: 'Other Operational Issue', code: 'OTHER_OPERATIONAL_ISSUE',
  sourceType: 'STAFF_REPORTED', measurementType: null, supported: true,
};
const eventType: OperationalEventType = {
  eventTypeId: 'event-checkout', code: 'CHECKOUT_CAPACITY', name: 'Checkout Capacity Issue',
  description: null, measurementType: 'CHECKOUT_CAPACITY', status: 'ACTIVE',
};
const eventPath = '/api/operational-event-types';
const fetchEventApi = vi.fn<typeof fetch>();
const mappingWrite = vi.fn<(path: string, ids: string[]) => void>();
const endpoint = (request: RequestInfo | URL) => new URL(String(request)).pathname;
const openEvents = () => fireEvent.click(screen.getByRole('tab', { name: 'Operational event types' }));
const openIncidents = () => fireEvent.click(screen.getByRole('tab', { name: 'Staff incident types' }));

const dialogMethods = [['showModal', true], ['close', false]] as const;
const stubbedMethods: string[] = [];
beforeAll(() => {
  for (const [method, open] of dialogMethods) {
    if (HTMLDialogElement.prototype[method]) continue;
    Object.defineProperty(HTMLDialogElement.prototype, method, { configurable: true, value(this: HTMLDialogElement) { this.open = open; } });
    stubbedMethods.push(method);
  }
});
afterAll(() => {
  for (const method of stubbedMethods) Reflect.deleteProperty(HTMLDialogElement.prototype, method);
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(listIncidentTypes).mockResolvedValue([type]);
  vi.mocked(listSlaPolicies).mockResolvedValue([]);
  vi.mocked(getFallDetection).mockResolvedValue({ enabled: false, sustainSeconds: 5, clearSeconds: 10, minConfidencePercent: 50 });
  const links = new Map<string, string[]>();
  vi.stubGlobal('fetch', async (request: RequestInfo | URL, init?: RequestInit) => {
    const path = endpoint(request);
    if (path === '/api/task-types' && !init?.body) return Response.json([
      { taskTypeId: 'custom', name: 'Check aisle', code: 'CUSTOM-1', status: 'ACTIVE' },
      { taskTypeId: 'retired', name: 'Old task', code: 'TT-OLD', status: 'INACTIVE' },
    ]);
    if (path.endsWith('/task-types') && path !== '/api/task-types') {
      if (init?.method === 'PUT') {
        const { taskTypeIds } = JSON.parse(String(init.body));
        mappingWrite(path, taskTypeIds);
        links.set(path, taskTypeIds);
      }
      return Response.json({ taskTypeIds: links.get(path) ?? [] });
    }
    return fetchEventApi(request, init);
  });
  fetchEventApi.mockImplementation(async request => {
    if (endpoint(request) === eventPath) return Response.json([eventType]);
    throw new Error(`Unexpected request to ${endpoint(request)}`);
  });
});
afterEach(() => vi.unstubAllGlobals());

it('pages each catalogue independently and resets to the first page on search', async () => {
  const ids = Array.from({ length: 11 }, (_, index) => String(index + 1).padStart(2, '0'));
  vi.mocked(listIncidentTypes).mockResolvedValue(ids.map(id => ({ ...staffType, incidentTypeId: id, name: `Incident ${id}` })));
  vi.stubGlobal('fetch', async (request: RequestInfo | URL) => {
    const path = endpoint(request);
    if (path === eventPath) return Response.json(ids.map(id => ({ ...eventType, eventTypeId: id, name: `Event ${id}` })));
    if (path === '/api/task-types') return Response.json(ids.map(id => ({
      taskTypeId: id, code: id, name: `Task ${id}`, status: 'ACTIVE',
    })));
    return Response.json([]);
  });
  render(<MemoryRouter><IncidentTypes /></MemoryRouter>);
  for (const [tab, label] of [['Operational event types', 'Event'], ['Staff incident types', 'Incident'], ['Task types', 'Task']]) {
    fireEvent.click(screen.getByRole('tab', { name: tab }));
    await screen.findByText(`${label} 01`);
    expect(screen.getByText('Page 1 of 2')).toBeVisible();
    expect(screen.queryByText(`${label} 11`)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText(`${label} 11`)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
  }
  fireEvent.change(screen.getByPlaceholderText('Search name'), { target: { value: 'Task 02' } });
  expect(screen.getByText('Page 1 of 1')).toBeVisible();
  expect(screen.getByText('Task 02')).toBeVisible();
});

it('creates a manual task type with one specialty and soft-deactivates it', async () => {
  const writes: RequestInit[] = [];
  fetchEventApi.mockImplementation(async (url, init) => {
    if (endpoint(url) === '/api/staff-specialties') return Response.json([{ specialtyId: 'floor', name: 'Floor Staff' }]);
    if (!init?.body) return Response.json([]);
    writes.push(init);
    return Response.json({ taskTypeId: 'new', code: 'CUSTOM-1', ...JSON.parse(String(init.body)) });
  });
  render(<MemoryRouter><IncidentTypes /></MemoryRouter>);
  fireEvent.click(screen.getByRole('tab', { name: 'Task types' }));
  const add = await screen.findByRole('button', { name: 'Add task type' });
  await waitFor(() => expect(add).toBeEnabled());
  fireEvent.click(add);
  const form = within(screen.getByRole('dialog'));
  fireEvent.change(form.getByLabelText('Name'), { target: { value: 'Restock' } });
  fireEvent.change(form.getByLabelText('Specialty'), { target: { value: 'floor' } });
  fireEvent.click(form.getByRole('button', { name: 'Create' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Deactivate Restock' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Deactivate' }));
  expect(await screen.findByRole('button', { name: 'Activate Restock' })).toBeInTheDocument();
  expect(writes.map(w => w.method)).toEqual(['POST', 'PUT']);
  expect(JSON.parse(String(writes[0].body))).toEqual({ name: 'Restock', description: null, requiredSpecialtyId: 'floor', status: 'ACTIVE' });
});

it('lets the admin add, edit and deactivate the objects sent to the obstruction detector', async () => {
  const writes: { path: string; method?: string; body: unknown }[] = [];
  fetchEventApi.mockImplementation(async (url, init) => {
    if (endpoint(url) === eventPath) return Response.json([eventType]);
    if (!init?.body) return Response.json([{ obstructionObjectId: 'box', name: 'Cardboard box', prompt: 'cardboard box', status: 'ACTIVE' }]);
    const body = JSON.parse(String(init.body));
    writes.push({ path: endpoint(url), method: init.method, body });
    if (body.status === 'INACTIVE') return Response.json({ detail: 'Active obstruction monitoring needs at least one active object.' }, { status: 409 });
    return Response.json({ obstructionObjectId: endpoint(url).split('/')[3] ?? 'new', ...body });
  });
  render(<MemoryRouter><IncidentTypes /></MemoryRouter>);
  fireEvent.click(screen.getByRole('tab', { name: 'Obstruction objects' }));
  expect(await screen.findByRole('cell', { name: 'Cardboard box' })).toBeVisible();
  expect(screen.queryByRole('columnheader', { name: 'Detection prompt' })).not.toBeInTheDocument();
  expect(screen.queryByText('cardboard box')).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Add object' }));
  let form = within(screen.getByRole('dialog'));
  fireEvent.change(form.getByLabelText('Name'), { target: { value: 'Ladder' } });
  expect(form.getByRole('button', { name: 'Create' })).toBeDisabled();
  fireEvent.change(form.getByLabelText('Detection prompt (English)'), { target: { value: ' step ladder ' } });
  fireEvent.click(form.getByRole('button', { name: 'Create' }));
  expect(await screen.findByRole('cell', { name: 'Ladder' })).toBeVisible();

  fireEvent.click(screen.getByRole('button', { name: 'Edit Cardboard box' }));
  form = within(screen.getByRole('dialog'));
  fireEvent.change(form.getByLabelText('Detection prompt (English)'), { target: { value: 'carton' } });
  fireEvent.click(form.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

  fireEvent.click(screen.getByRole('button', { name: 'Deactivate Cardboard box' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Deactivate' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('needs at least one active object');
  expect(writes).toEqual([
    { path: '/api/obstruction-objects', method: 'POST', body: { name: 'Ladder', prompt: 'step ladder', status: 'ACTIVE' } },
    { path: '/api/obstruction-objects/box', method: 'PUT', body: { name: 'Cardboard box', prompt: 'carton', status: 'ACTIVE' } },
    { path: '/api/obstruction-objects/box', method: 'PUT', body: { name: 'Cardboard box', prompt: 'carton', status: 'INACTIVE' } },
  ]);
});

it('deactivates only after confirmation and reactivates using the operational event ID', async () => {
  fetchEventApi.mockResolvedValueOnce(Response.json([eventType]))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(Response.json(eventType));
  render(<MemoryRouter><IncidentTypes /></MemoryRouter>);
  const deactivate = await screen.findByRole('button', { name: 'Deactivate Checkout Capacity Issue' });
  expect(screen.getByRole('columnheader', { name: 'Status' })).toBeVisible();
  expect(screen.getByRole('cell', { name: 'Active' })).toBeVisible();
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Activate Checkout Capacity Issue' })).not.toBeInTheDocument();

  fireEvent.click(deactivate);
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
  expect(fetchEventApi).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('cell', { name: 'Active' })).toBeVisible();
  fireEvent.click(deactivate);
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Deactivate type' }));
  const activate = await screen.findByRole('button', { name: 'Activate Checkout Capacity Issue' });
  expect(screen.getByRole('cell', { name: 'Inactive' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Deactivate Checkout Capacity Issue' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Edit Checkout Capacity Issue' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Close details' })).not.toBeInTheDocument();
  expect(endpoint(fetchEventApi.mock.calls[1][0])).toBe(`${eventPath}/${eventType.eventTypeId}`);
  expect(fetchEventApi.mock.calls[1][1]?.method).toBe('DELETE');

  fireEvent.click(activate);
  expect(await screen.findByRole('cell', { name: 'Active' })).toBeVisible();
  expect(endpoint(fetchEventApi.mock.calls[2][0])).toBe(`${eventPath}/${eventType.eventTypeId}`);
  expect(fetchEventApi.mock.calls[2][1]?.method).toBe('PUT');
  expect(JSON.parse(String(fetchEventApi.mock.calls[2][1]?.body))).toEqual({
    name: eventType.name, description: null, measurementType: eventType.measurementType, status: 'ACTIVE',
  });
  expect(updateIncidentType).not.toHaveBeenCalled();
});

it('keeps the event type active when its monitoring rules prevent deactivation', async () => {
  const detail = 'Disable monitoring rules before deactivating this event type.';
  fetchEventApi.mockResolvedValueOnce(Response.json([eventType]))
    .mockResolvedValueOnce(Response.json({ code: 'OPERATIONAL_EVENT_TYPE_IN_USE', detail }, { status: 409 }));
  render(<MemoryRouter><IncidentTypes /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: 'Deactivate Checkout Capacity Issue' }));
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.click(dialog.getByRole('button', { name: 'Deactivate type' }));
  expect(await dialog.findByRole('alert')).toHaveTextContent(detail);
  expect(screen.getByRole('cell', { name: 'Active' })).toBeVisible();
  expect(dialog.getByRole('button', { name: 'Cancel' })).toBeEnabled();
});

it('routes the camera event and missing staff incident policy to their own SLA tabs', async () => {
  vi.mocked(listIncidentTypes).mockResolvedValue([type, staffType]);
  render(<MemoryRouter><IncidentTypes /></MemoryRouter>);
  expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual([
    'Operational event types', 'Staff incident types', 'Task types', 'Obstruction objects',
  ]);
  expect(screen.getByRole('tab', { name: 'Operational event types', selected: true })).toBeVisible();
  await screen.findByRole('button', { name: /^Checkout Capacity Issue/ });
  openIncidents();

  expect(screen.getByRole('heading', { name: 'Event, incident & task types' })).toBeInTheDocument();
  expect(screen.getByRole('tab', { name: 'Staff incident types', selected: true })).toBeInTheDocument();
  expect(await screen.findByRole('link', { name: 'Missing incident SLA for Other Operational Issue' })).toHaveAttribute('href', '/admin/sla-policies?scope=incident&typeId=other');
  expect(screen.queryByRole('button', { name: /Checkout Capacity Issue/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /^Other Operational Issue/i }));
  expect(screen.getByRole('button', { name: 'Close details' })).toBeInTheDocument();
  expect(screen.queryByLabelText('Priority')).not.toBeInTheDocument();

  openEvents();
  expect(await screen.findByRole('link', { name: 'Operational event SLA' })).toHaveAttribute('href', '/admin/sla-policies?scope=event&typeId=event-checkout');
  expect(screen.queryByRole('heading', { name: 'Camera monitoring' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Other Operational Issue/i })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Add incident type' })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: /^Checkout Capacity Issue/ }));
  expect(screen.getByRole('heading', { name: 'Checkout Capacity Issue' })).toBeInTheDocument();
  expect(screen.queryByText(/Measurement|CHECKOUT_CAPACITY/i)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Close details' }));
  expect(screen.queryByRole('heading', { name: 'Checkout Capacity Issue' })).not.toBeInTheDocument();
});

it('creates an inactive event type and edits its measurement through the event catalogue API', async () => {
  const created: OperationalEventType = { ...eventType, eventTypeId: 'event-custom', code: 'CUSTOM_TYPE',
    name: 'Custom event', measurementType: 'CROWD_DENSITY', status: 'INACTIVE' };
  const edited: OperationalEventType = { ...created, name: 'New name', description: 'Details', measurementType: 'QUEUE_LENGTH' };
  fetchEventApi.mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(Response.json(created)).mockResolvedValueOnce(Response.json(edited));
  render(<MemoryRouter><IncidentTypes /></MemoryRouter>);
  const add = screen.getByRole('button', { name: 'Add operational event type' });
  await waitFor(() => expect(add).toBeEnabled());
  fireEvent.click(add);
  const create = within(screen.getByRole('dialog', { name: 'Add operational event type' }));
  fireEvent.change(create.getByLabelText('Code'), { target: { value: 'custom type' } });
  fireEvent.change(create.getByLabelText('Name'), { target: { value: created.name } });
  fireEvent.change(create.getByLabelText('Measurement type'), { target: { value: 'crowd_density' } });
  expect(create.queryByLabelText('Require before photo')).not.toBeInTheDocument();
  fireEvent.click(await create.findByRole('checkbox', { name: /Check aisle/ }));
  expect(create.queryByText('Old task')).not.toBeInTheDocument();
  fireEvent.click(create.getByRole('button', { name: 'Create operational event type' }));

  const edit = await screen.findByRole('button', { name: 'Edit Custom event' });
  expect(screen.getByRole('cell', { name: 'Inactive' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Activate Custom event' })).toBeVisible();
  expect(endpoint(fetchEventApi.mock.calls[1][0])).toBe(eventPath);
  expect(fetchEventApi.mock.calls[1][1]?.method).toBe('POST');
  const { eventTypeId: id, ...createPayload } = created;
  expect(JSON.parse(String(fetchEventApi.mock.calls[1][1]?.body))).toEqual(createPayload);
  fireEvent.click(edit);
  const form = within(screen.getByRole('dialog', { name: 'Edit operational event type' }));
  expect(form.getByLabelText('Code')).toHaveAttribute('readonly');
  fireEvent.change(form.getByLabelText('Name'), { target: { value: edited.name } });
  fireEvent.change(form.getByLabelText('Description'), { target: { value: 'Details' } });
  expect(mappingWrite).toHaveBeenCalledWith(eventPath + '/event-custom/task-types', ['custom']);
  expect(form.queryByRole('checkbox', { name: /Check aisle/ })).not.toBeInTheDocument();
  expect(form.getByText('Edit task mapping from type details.')).toBeInTheDocument();
  fireEvent.change(form.getByLabelText('Measurement type'), { target: { value: edited.measurementType } });
  fireEvent.click(form.getByRole('button', { name: 'Save changes' }));

  expect(await screen.findByRole('button', { name: 'Edit New name' })).toBeVisible();
  expect(mappingWrite).toHaveBeenLastCalledWith(eventPath + '/event-custom/task-types', ['custom']);
  expect(endpoint(fetchEventApi.mock.calls[2][0])).toBe(`${eventPath}/${id}`);
  expect(fetchEventApi.mock.calls[2][1]?.method).toBe('PUT');
  expect(JSON.parse(String(fetchEventApi.mock.calls[2][1]?.body))).toEqual({
    name: edited.name, description: edited.description, measurementType: edited.measurementType, status: 'INACTIVE',
  });
  expect(createIncidentType).not.toHaveBeenCalled();
  expect(updateIncidentType).not.toHaveBeenCalled();
});

it('keeps staff incident types available when the backend lacks the operational catalogue API', async () => {
  vi.mocked(listIncidentTypes).mockResolvedValue([type, staffType]);
  fetchEventApi.mockResolvedValueOnce(new Response(null, { status: 404 }));
  render(<MemoryRouter><IncidentTypes /></MemoryRouter>);
  expect(await screen.findByRole('alert')).toHaveTextContent('currently unavailable');
  expect(screen.getByRole('button', { name: 'Add operational event type' })).toBeDisabled();
  expect(screen.queryByRole('button', { name: /^Checkout Capacity Issue/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: 'Staff incident types' }));
  expect(await screen.findByRole('button', { name: 'Edit Other Operational Issue' })).toBeVisible();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('shows staff incident status and changes it through the row actions', async () => {
  const incident = { ...staffType, description: 'Review the reported issue.', requiresBeforePhoto: true };
  vi.mocked(listIncidentTypes).mockResolvedValue([incident]);
  vi.mocked(updateIncidentType).mockResolvedValueOnce({ ...incident, status: 'INACTIVE' }).mockResolvedValueOnce(incident);
  render(<MemoryRouter><IncidentTypes /></MemoryRouter>);
  openIncidents();
  fetchEventApi.mockClear(); // Ignore the initial Event tab load.

  const deactivate = await screen.findByRole('button', { name: `Deactivate ${incident.name}` });
  expect(screen.getByRole('columnheader', { name: 'Status' })).toBeVisible();
  expect(screen.getByRole('cell', { name: 'Active' })).toBeVisible();
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  fireEvent.click(deactivate);
  const dialog = within(screen.getByRole('dialog', { name: `Deactivate ${incident.name}?` }));
  expect(dialog.getByText(/new reports/)).toBeVisible();
  fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
  expect(updateIncidentType).not.toHaveBeenCalled();
  expect(screen.getByRole('cell', { name: 'Active' })).toBeVisible();

  fireEvent.click(deactivate);
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Deactivate type' }));
  const activate = await screen.findByRole('button', { name: `Activate ${incident.name}` });
  expect(screen.getByRole('cell', { name: 'Inactive' })).toBeVisible();
  const fields = { name: incident.name, description: incident.description, requiresBeforePhoto: true };
  expect(updateIncidentType).toHaveBeenNthCalledWith(1, incident.incidentTypeId, { ...fields, status: 'INACTIVE' });

  fireEvent.click(activate);
  expect(await screen.findByRole('cell', { name: 'Active' })).toBeVisible();
  expect(updateIncidentType).toHaveBeenNthCalledWith(2, incident.incidentTypeId, { ...fields, status: 'ACTIVE' });
  expect(fetchEventApi).not.toHaveBeenCalled();
});

it('adds and edits a staff incident type through the catalogue actions', async () => {
  vi.mocked(createIncidentType).mockResolvedValue(staffType);
  vi.mocked(updateIncidentType).mockResolvedValue({ ...staffType, name: 'Other issue', requiresBeforePhoto: true });
  render(<MemoryRouter><IncidentTypes /></MemoryRouter>);
  openIncidents();

  const add = screen.getByRole('button', { name: 'Add incident type' });
  await waitFor(() => expect(add).toBeEnabled());
  fireEvent.click(add);
  const create = within(screen.getByRole('dialog', { name: 'Add staff incident type' }));
  fireEvent.change(create.getByLabelText('Code'), { target: { value: 'other operational issue' } });
  fireEvent.change(create.getByLabelText('Name'), { target: { value: staffType.name } });
  fireEvent.click(await create.findByRole('checkbox', { name: /Check aisle/ }));
  fireEvent.click(create.getByRole('button', { name: 'Create incident type' }));

  const edit = await screen.findByRole('button', { name: `Edit ${staffType.name}` });
  expect(screen.getByRole('columnheader', { name: 'Action' })).toBeVisible();
  expect(createIncidentType).toHaveBeenCalledWith({ code: staffType.code, name: staffType.name, description: null, requiresBeforePhoto: false, status: 'ACTIVE' });
  fireEvent.click(edit);
  const form = within(screen.getByRole('dialog', { name: 'Edit staff incident type' }));
  expect(form.getByLabelText('Code')).toHaveAttribute('readonly');
  fireEvent.change(form.getByLabelText('Name'), { target: { value: 'Other issue' } });
  expect(mappingWrite).toHaveBeenCalledWith('/api/incident-types/other/task-types', ['custom']);
  expect(form.queryByRole('checkbox', { name: /Check aisle/ })).not.toBeInTheDocument();
  fireEvent.click(form.getByRole('switch', { name: 'Require before photo' }));
  fireEvent.click(form.getByRole('button', { name: 'Save changes' }));

  expect(await screen.findByRole('button', { name: 'Edit Other issue' })).toBeVisible();
  expect(updateIncidentType).toHaveBeenCalledWith('other', { name: 'Other issue', description: null, requiresBeforePhoto: true, status: 'ACTIVE' });
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it('edits detection criteria without a second switch and controls detection from the row', async () => {
  const fallen: IncidentType = { ...staffType, incidentTypeId: 'fallen', code: 'FALLEN_PERSON', name: 'Fallen Person' };
  vi.mocked(listIncidentTypes).mockResolvedValue([fallen, staffType]);
  vi.mocked(updateIncidentType).mockResolvedValue({ incidentTypeId: 'fallen', code: 'FALLEN_PERSON', name: 'Fallen Person', description: null, requiresBeforePhoto: false, status: 'ACTIVE' });
  vi.mocked(setFallDetectionParameters).mockResolvedValue({ enabled: false, sustainSeconds: 3, clearSeconds: 10, minConfidencePercent: 50 });
  render(<MemoryRouter><IncidentTypes /></MemoryRouter>);
  openIncidents();

  fireEvent.click(await screen.findByRole('button', { name: 'Edit Other Operational Issue' }));
  expect(screen.queryByRole('group', { name: 'Fall detection' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

  fireEvent.click(screen.getByRole('button', { name: 'Edit Fallen Person' }));
  const fall = await screen.findByRole('group', { name: 'Fall detection' });
  const lying = await within(fall).findByRole('spinbutton', { name: 'Lying time before alert (seconds)' });
  expect(lying).toHaveValue(5);
  fireEvent.change(lying, { target: { value: '0' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Lying time must be a whole number from 1 to 60 seconds.');
  expect(updateIncidentType).not.toHaveBeenCalled();

  fireEvent.change(lying, { target: { value: '3' } });
  expect(within(fall).queryByRole('checkbox')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(setFallDetectionParameters).toHaveBeenCalledWith({ sustainSeconds: 3, clearSeconds: 10, minConfidencePercent: 50 });
  expect(updateIncidentType).toHaveBeenCalledWith('fallen', expect.objectContaining({ status: fallen.status }));
  vi.mocked(updateIncidentType).mockResolvedValueOnce({ ...fallen, status: 'INACTIVE' });
  fireEvent.click(screen.getByRole('button', { name: 'Deactivate Fallen Person' }));
  expect(screen.getByText(/Fall detection will stop/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Deactivate type' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Activate Fallen Person' }));
  await screen.findByRole('button', { name: 'Deactivate Fallen Person' });
  expect(updateIncidentType).toHaveBeenLastCalledWith('fallen', expect.objectContaining({ status: 'ACTIVE' }));
  expect(setFallDetectionParameters).toHaveBeenCalledTimes(1);
});

it('explains a partial Fallen Person save and preserves detection inputs for retry', async () => {
  const fallen: IncidentType = { ...staffType, incidentTypeId: 'fallen', code: 'FALLEN_PERSON', name: 'Fallen Person' };
  vi.mocked(listIncidentTypes).mockResolvedValue([fallen]);
  vi.mocked(updateIncidentType).mockResolvedValue(fallen);
  vi.mocked(setFallDetectionParameters).mockRejectedValueOnce(new Error('Detection API unavailable'))
    .mockResolvedValueOnce({ enabled: false, sustainSeconds: 3, clearSeconds: 10, minConfidencePercent: 50 });
  render(<MemoryRouter><IncidentTypes /></MemoryRouter>); openIncidents();
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Fallen Person' }));
  const lying = await screen.findByRole('spinbutton', { name: 'Lying time before alert (seconds)' });
  await waitFor(() => expect(lying).toHaveValue(5));
  fireEvent.change(lying, { target: { value: '3' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Incident type saved, but fall detection settings could not be confirmed');
  expect(lying).toHaveValue(3);
  expect(updateIncidentType).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(setFallDetectionParameters).toHaveBeenCalledTimes(2);
});
