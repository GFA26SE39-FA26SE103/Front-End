import { NavLink } from 'react-router-dom';
import s from './OperatorSurveillance.module.css';
export function SurveillanceTabs() {
  return <nav className={s.tabs} aria-label="Camera workspace">
    <NavLink to="/operator/surveillance" className={({isActive})=>isActive?s.active:undefined}>Surveillance</NavLink>
    <NavLink to="/operator/floor-map" className={({isActive})=>isActive?s.active:undefined}>Floor map</NavLink>
  </nav>;
}
