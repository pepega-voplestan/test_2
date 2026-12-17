import { lazy, type ComponentType } from 'react';
import type { UseEvent } from './useEvent';

export interface FrontendProps {
  event: UseEvent;
}

/**
 * `events.frontend` → the front end drawn for that event and the mechanic it draws. An
 * event with no frontend gets its mechanic's plain page. The names and mechanics must
 * match FRONTENDS in api/src/events/frontends.js (a unit test checks it); a new front end
 * is a line there and one here (SC-002).
 */
export const frontends: Record<string, { mechanic: string; component: React.LazyExoticComponent<ComponentType<FrontendProps>> }> = {
  'winter-wheel': { mechanic: 'points', component: lazy(() => import('./mechanics/points/wheel/WheelFrontend')) },
};
