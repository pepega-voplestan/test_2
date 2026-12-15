import { lazy, type ComponentType } from 'react';
import type { UseEvent } from './useEvent';

export interface FrontendProps {
  event: UseEvent;
}

/**
 * `events.frontend` → the front end drawn for that event. An event with no frontend gets
 * the generic page. The keys must match FRONTENDS in api/src/events/frontends.js
 * (a unit test checks it); a new front end is a line there and one here (SC-002).
 */
export const frontends: Record<string, React.LazyExoticComponent<ComponentType<FrontendProps>>> = {
  'winter-wheel': lazy(() => import('./wheel/WheelFrontend')),
};
