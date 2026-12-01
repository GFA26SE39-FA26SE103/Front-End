import { Navigate, useSearchParams } from 'react-router-dom';

/** Keep old staffing links working after staffing moved into the weekly roster. */
export default function ZoneStaffing() {
  const [search] = useSearchParams();
  const next = new URLSearchParams(search);
  next.delete('view');
  return <Navigate replace to={`/manager/schedule?${next}`} />;
}
