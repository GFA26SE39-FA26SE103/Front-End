import { useCallback, useState, type ReactNode } from 'react';
import { Dialog } from './Dialog';
import { Button } from './ui';
import s from './ConfirmDialog.module.css';

export type ConfirmRequest = { title: string; message: ReactNode; confirmLabel: string; cancelLabel?: string };

/** In-app replacement for window.confirm: `await confirm({...})` resolves to the choice. Render `confirmDialog` once in the component. */
export function useConfirm() {
  const [pending, setPending] = useState<ConfirmRequest & { resolve: (confirmed: boolean) => void }>();
  const confirm = useCallback((request: ConfirmRequest) => new Promise<boolean>(resolve => setPending({ ...request, resolve })), []);
  /** Runs `action` at once when nothing would be lost; otherwise only after the user agrees to discard. */
  const guardDiscard = (dirty: boolean, message: string, action: () => void) => {
    if (!dirty) { action(); return; }
    void confirm({ title: 'Discard changes?', message, confirmLabel: 'Discard changes', cancelLabel: 'Keep editing' })
      .then(confirmed => { if (confirmed) action(); });
  };
  const answer = (confirmed: boolean) => { pending?.resolve(confirmed); setPending(undefined); };
  const confirmDialog = pending && <Dialog title={pending.title} busy={false} onClose={() => answer(false)}>
    <p className={s.message}>{pending.message}</p>
    <div className={s.actions}>
      <Button variant="secondary" data-autofocus onClick={() => answer(false)}>{pending.cancelLabel ?? 'Cancel'}</Button>
      <Button variant="dangerGhost" onClick={() => answer(true)}>{pending.confirmLabel}</Button>
    </div>
  </Dialog>;
  return { confirm, guardDiscard, confirmDialog };
}
