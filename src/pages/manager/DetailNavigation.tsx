import { Link, useLocation, useNavigate, type LinkProps } from 'react-router-dom';
import s from './DetailNavigation.module.css';

export function DetailLink({ className, state, ...props }: LinkProps) {
  const location = useLocation();
  return <Link {...props} className={className ?? s.action}
    state={{ ...state, detailOrigin: location.pathname + location.search }} />;
}

export function DetailBack({ fallback }: { fallback: string }) {
  const { state, pathname } = useLocation();
  const role = pathname.split('/')[1];
  const navigate = useNavigate();
  const origin = state?.detailOrigin;
  const from = typeof origin === 'string' && origin.startsWith(`/${role}/`) && /^\/(manager|operator)\/[\w-]+(?:\/[^/?#]+)?(?:\?[^#]*)?$/.test(origin);
  const path = from ? origin : state?.inboxReturn ? `/${role}/notifications` : fallback;
  const [, , section, id] = path.split('?')[0].split('/');
  const label = id && section.endsWith('s') ? section.slice(0, -1) : section;
  return <Link className={s.back} to={path} onClick={event => {
    if (from && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && event.button === 0) {
      event.preventDefault();
      navigate(-1);
    }
  }}>← Back to {label}</Link>;
}
