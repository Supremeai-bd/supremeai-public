import { createAuthenticatedPagesRelay } from '../../_lib/edgeHelpers';

/** W5 hard-cut — ক্যানোনিক্যাল উৎস: `supremeai-core-edge` (`/api/agent/execute`)। */
export const onRequest = createAuthenticatedPagesRelay(
  'Authentication is required for agent execution.'
);
