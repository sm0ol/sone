import { memo } from 'react';
import { SoneHeader as SoneHeaderView } from './TimerBar';

/** Memoized header: the 1 Hz timer tick in `App` must not re-render it. */
export const SoneHeader = memo(SoneHeaderView);
