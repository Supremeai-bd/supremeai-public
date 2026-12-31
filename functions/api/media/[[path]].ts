// বাংলা মন্তব্য (#3191-follow-up): /api/media/* পরিবারটি আজ পর্যন্ত প্রকৃত অচল ছিল —
// শুধু screenshots.ts-এর function-ফাইল ছিল, বাকি পাথগুলো catch-all প্রক্সির (api/[[path]].ts)
// ভাসমানে backend-gateway-তে গিয়ে 404 খেত (live প্রমাণ: /api/media/generate-image ও
// /api/media/code-to-image দুটোই 404)। একই এক-লাইনের honoAdapter প্যাটার্ন (transcribe.ts)
// পুরো পরিবারকে unified Hono API-তে (src/api/app.ts → createMediaRoutes) নিয়ে যায়।
// স্ট্যাটিক screenshots.ts নিজের ফাইলেই প্রাধান্য পায় (Pages: static > dynamic)।
export { onRequestViaHono as onRequest } from '../../_lib/honoAdapter';
