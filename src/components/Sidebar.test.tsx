import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it } from 'vitest';
import { Sidebar } from './Sidebar';

const sidebar = () => render(<MemoryRouter><Sidebar label="Operator" items={[{ to: '/operator/tasks', label: 'Tasks', icon: 'nav-file' }]} /></MemoryRouter>);

beforeEach(() => localStorage.clear());

it('collapses to named icons, keeps Logout and remembers the choice', () => {
  const page = sidebar();
  expect(screen.getByText('OPERATOR')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }));
  page.unmount();

  sidebar();
  expect(screen.queryByText('OPERATOR')).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Tasks' })).toHaveAttribute('title', 'Tasks');
  expect(screen.getByRole('button', { name: 'Logout' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Expand sidebar' }));
  expect(screen.getByText('OPERATOR')).toBeInTheDocument();
});
