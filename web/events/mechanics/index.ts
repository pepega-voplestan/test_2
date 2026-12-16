import type { ComponentType } from 'react';
import type { UseEvent } from '../useEvent';
import PointsPage from './points/PointsPage';

/** `event.mechanic` → the plain page drawn when the event has no front end of its own. */
export const mechanicPages: Record<string, ComponentType<{ event: UseEvent }>> = {
  points: PointsPage,
};
