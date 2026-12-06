import type { Express } from 'express';

/**
 * বাংলা মন্তব্য (#582): Git OAuth এখন unified Hono route `src/api/routes/gitOauth.ts`-এ।
 * `server.ts` আগেই `mountApiOnExpress` দিয়ে `/api/git/oauth/*` path-গুলো Hono-কে দেয়, তাই এই
 * register কল কিছুই নিবন্ধন করে না (Express-এ এই path আর পৌঁছায় না)। শুধু `server.ts`-এর বিদ্যমান
 * import/কল সচল রাখতে থাকছে — অন্য একটি open PR একই সময়ে `server.ts` বদলাচ্ছে বলে এখানে
 * হাত দেওয়া হয়নি। পরের ছোট PR-এ এই ফাইল ও `server.ts`-এর কলটি মুছে ফেলা হবে।
 */
export interface GitOauthContext {
  PORT: number;
}

export function registerGitOauthRoutes(_app: Express, _ctx: GitOauthContext): void {
  // ইচ্ছাকৃতভাবে no-op — দেখুন উপরের মন্তব্য।
}
