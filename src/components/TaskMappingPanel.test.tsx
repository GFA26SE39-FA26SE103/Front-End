import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getTaskTypeMapping, listTaskTypes, saveTaskTypeMapping } from '../api/taskTypes';
import { TaskMappingPanel } from './TaskMappingPanel';
vi.mock('../api/taskTypes',()=>({getTaskTypeMapping:vi.fn(),listTaskTypes:vi.fn(),saveTaskTypeMapping:vi.fn()}));
const task={taskTypeId:'t',code:'TT-1',name:'Clean spill',description:null,status:'ACTIVE' as const,requiredSpecialtyId:null};
describe('Task mapping panel',()=>{
 beforeEach(()=>{vi.clearAllMocks();vi.mocked(listTaskTypes).mockResolvedValue([task]);vi.mocked(getTaskTypeMapping).mockResolvedValue({taskTypeIds:['t']});vi.mocked(saveTaskTypeMapping).mockResolvedValue({taskTypeIds:[]});});
 it('shows linked names and saves mapping separately from type details',async()=>{
  render(<TaskMappingPanel scope="incident-types" id="incident"/>);
  expect(await screen.findByText('Clean spill')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Edit mapping'}));
  fireEvent.click(screen.getByRole('checkbox',{name:'Clean spill'}));
  fireEvent.click(screen.getByRole('button',{name:'Save mapping'}));
  await waitFor(()=>expect(saveTaskTypeMapping).toHaveBeenCalledWith('incident-types','incident',[]));
  expect(await screen.findByText('No tasks mapped')).toBeInTheDocument();
 });
 it('does not save when mapping edits are cancelled',async()=>{
  render(<TaskMappingPanel scope="operational-event-types" id="event"/>);
  fireEvent.click(await screen.findByRole('button',{name:'Edit mapping'}));
  fireEvent.click(screen.getByRole('checkbox',{name:'Clean spill'}));
  fireEvent.click(screen.getByRole('button',{name:'Cancel mapping'}));
  expect(screen.getByText('Clean spill')).toBeInTheDocument();
  expect(saveTaskTypeMapping).not.toHaveBeenCalled();
 });
});
