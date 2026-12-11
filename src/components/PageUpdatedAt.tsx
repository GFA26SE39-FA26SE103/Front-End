import s from './AdminLayout.module.css';

export type PageSnapshotProps = { updatedAt?: string; timeZone?: string };

export function PageUpdatedAt({ updatedAt, timeZone = 'Asia/Ho_Chi_Minh' }: PageSnapshotProps) {
  if (!updatedAt) return null;
  return <time className={s.updatedAt} dateTime={updatedAt}>Updated {new Date(updatedAt).toLocaleString('en-GB', {
    timeZone, dateStyle: 'medium', timeStyle: 'short',
  })}</time>;
}
