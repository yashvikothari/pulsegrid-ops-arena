import { Navigate } from 'react-router-dom';
import { useSettingsStore } from '../store/settingsStore';
import { isModePath } from './modes';

/** Sends `/` to the last visited mode, or the Lab on first visit. */
export function IndexRedirect() {
  const last = useSettingsStore((s) => s.lastRoute);
  return <Navigate to={isModePath(last) ? last : '/lab'} replace />;
}
