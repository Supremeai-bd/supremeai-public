// বাংলা মন্তব্য: হ্যান্ডলার এখন src/api/routes/telemetry.ts-এ (Hono) — Express ও Edge একই কোড চালায়।
export { onRequestViaHono as onRequest } from '../../_lib/honoAdapter';
