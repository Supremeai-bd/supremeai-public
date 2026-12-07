/**
 * plain web `Request` দিয়ে চলা Hono রাউটগুলোর জন্য server.ts-এর durable
 * `recordAudit` অ্যাডাপ্টার (W5 — incidents ও control-plane দুটো holder এটাই
 * ব্যবহার করে, প্রতিটি holder-এ কপি নয়)।
 *
 * বাংলা মন্তব্ব: `getClientIp(req)` শুধু `req.ip || req.socket.remoteAddress` পড়ে —
 * plain Request-এ দুটোই নেই, তাই forwarded header থেকে IP আগে বের করে `{ip}`
 * object দিই। `resolveAuditActor`-ও headers প্রপার্টি হিসেবে পড়ে (Headers
 * instance নয়) — সেটা holder-এর কাজ, এখানে শুধু IP।
 */
export function createPlainRequestAudit(
  recordAudit: (
    actor: string,
    action: string,
    resource: string,
    details: string,
    req?: never
  ) => unknown
): (
  actor: string,
  action: string,
  resource: string,
  details: string,
  request?: Request
) => unknown {
  return (actor, action, resource, details, request) => {
    const ip = String(
      (request && request.headers.get('x-forwarded-for')) ||
        (request && request.headers.get('x-real-ip')) ||
        ''
    )
      .split(',')[0]
      .trim();
    return recordAudit(actor, action, resource, details, { ip } as never);
  };
}
