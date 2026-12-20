import { createAuthenticatedPagesRelay } from '../../../_lib/edgeHelpers';

/** W3 hard-cut — ক্যানোনিক্যাল উৎস: `supremeai-core-edge` (`/api/user/memories/*`)। */
export const onRequest = createAuthenticatedPagesRelay('Sign in to access AI Memory.');
