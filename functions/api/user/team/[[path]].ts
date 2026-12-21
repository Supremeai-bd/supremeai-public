import { createAuthenticatedPagesRelay } from '../../../_lib/edgeHelpers';

/** W3 hard-cut — ক্যানোনিক্যাল উৎস: `supremeai-core-edge` (`/api/user/team/*`)। */
export const onRequest = createAuthenticatedPagesRelay('Sign in to manage your team.');
