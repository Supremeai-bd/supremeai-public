// বাংলা মন্তব্য: Node ও Edge একই Hono রিসার্চ হ্যান্ডলার চালায় (`src/api/routes/research.ts`)।
export { handleDeepResearch, type DeepResearchDeps } from '../../../src/api/routes/research';
export { onRequestViaHono as onRequest } from '../../_lib/honoAdapter';
