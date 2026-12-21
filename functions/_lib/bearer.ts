// বাংলা মন্তব্য (#2238): non-guest bearer extraction-এর একমাত্র উৎস —
// edge auth (edge/auth.ts থেকে re-export) ও api workspace browser-token দুটো
// এখান থেকে পড়ে; #2114 split-এর pair-4 clone এভাবেই মোছে।
export function extractNonGuestBearer(request: Request): string | null {
  const raw = (request.headers.get('Authorization') || '').trim();
  const bearer = raw.startsWith('Bearer ') ? raw.slice(7).trim() : '';
  if (!bearer || bearer.startsWith('tok_guest_') || bearer.startsWith('sk-supreme-guest')) {
    return null;
  }
  return bearer;
}
