/**
 * বাংলা মন্তব্য: server-side backend-origin-এর একক সোর্স-অব-ট্রুথ (Tier-2 audit #9 root-fix)।
 * আগে `SUPREMEAI_BACKEND_URL` রেজোলিউশন-এক্সপ্রেশন ১৪+ জায়গায় ইনলাইন কপি হয়ে ছিল —
 * ৬ জায়গায় তো হার্ডকোড literal-ই বাইপাস হয়ে গিয়েছিল। ব্যাকএন্ড origin বদলালে এখন
 * এই ফাইলটাই একমাত্র জায়গা (ডিফল্ট ভ্যালু generated/studioContracts SSOT থেকে আসে)।
 */
import { DEFAULT_BACKEND_ORIGIN } from '../generated/studioContracts';

export function resolveBackendOrigin(): string {
  return process.env.SUPREMEAI_BACKEND_URL?.trim() || DEFAULT_BACKEND_ORIGIN;
}
