import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppErrorBoundary, PageErrorBoundary } from './ErrorBoundary';

let broken = true;
function Page() {
  if (broken) throw new Error('broken page');
  return <p>Page works</p>;
}
function Layout({ title, children }: { title: string; children: ReactNode }) {
  return <><nav><Link to="/ok">Other page</Link><Link to="/broken">Broken page</Link></nav><h1>{title}</h1>{children}</>;
}
const show = (path: string) => render(
  <MemoryRouter initialEntries={[path]}><AppErrorBoundary><Routes>
    <Route element={<PageErrorBoundary layout={Layout} />}>
      <Route path="/broken" element={<Page />} />
      <Route path="/ok" element={<Layout title="Fine">Other content</Layout>} />
    </Route>
    <Route path="/login" element={<Page />} />
  </Routes></AppErrorBoundary></MemoryRouter>,
);

beforeEach(() => { broken = true; vi.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => vi.restoreAllMocks());

it('keeps the sidebar when a page fails, and leaves the message on another page', () => {
  show('/broken');
  expect(screen.getByRole('heading', { name: 'Something went wrong' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('link', { name: 'Other page' }));
  expect(screen.getByText('Other content')).toBeInTheDocument();
  expect(screen.queryByRole('alert')).toBeNull();
  // Entering a failing page shows the message, and its own link tries once more.
  fireEvent.click(screen.getByRole('link', { name: 'Broken page' }));
  expect(screen.getByRole('alert')).toBeInTheDocument();
  broken = false;
  fireEvent.click(screen.getByRole('link', { name: 'Broken page' }));
  expect(screen.getByText('Page works')).toBeInTheDocument();
});

it('shows a message instead of a blank screen outside a workspace', () => {
  show('/login');
  expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong');
  expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
});
