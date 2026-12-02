import { onRequest as edgeTtsHandler } from './tts/edge';
import type { PagesContext } from '../_lib/edgeHelpers';

// বাংলা মন্তব্য: `/api/tts` এন্ট্রিপয়েন্ট সরাসরি অরিজিন-গার্ড ও রেট-লিমিট যুক্ত `/api/tts/edge` হ্যান্ডলারে ডেলিগেট করে (Issue #306)।
export async function onRequest(context: PagesContext): Promise<Response> {
  return edgeTtsHandler(context);
}
