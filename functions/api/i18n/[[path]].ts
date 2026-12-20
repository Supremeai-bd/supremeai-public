// বাংলা মন্তব্য: Node ও Edge একই Hono i18n handler চালায় (`/api/i18n/:lang`); CORS adapter-এর দায়িত্ব।
export { onRequestViaHono as onRequest } from '../../_lib/honoAdapter';
