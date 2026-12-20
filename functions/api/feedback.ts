// বাংলা মন্তব্য: Node ও Edge একই Hono ফিডব্যাক হ্যান্ডলার চালায় (`/api/feedback`); CORS adapter-এর দায়িত্ব।
export { onRequestViaHono as onRequest } from '../_lib/honoAdapter';
