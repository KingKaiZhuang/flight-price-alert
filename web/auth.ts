// 由 Auth.js 處理 Google OAuth，以及本機網站的登入工作階段。

import NextAuth, { type DefaultSession } from "next-auth";
import Google from "next-auth/providers/google";
import { runPythonModule } from "./lib/python";

declare module "next-auth" {
  interface Session {
    user: DefaultSession["user"] & { id?: string };
  }
}

export function googleAuthUrl() {
  const { AUTH_URL, AUTH_SECRET, AUTH_GOOGLE_ID, AUTH_GOOGLE_SECRET } = process.env;
  if (!AUTH_URL || !AUTH_SECRET || !AUTH_GOOGLE_ID || !AUTH_GOOGLE_SECRET || !URL.canParse(AUTH_URL)) {
    return null;
  }
  return new URL(AUTH_URL);
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [Google],
  session: { strategy: "jwt" },
  pages: { signIn: "/account", error: "/account" },
  callbacks: {
    async jwt({ token, account, user, profile }) {
      if (account?.provider === "google") {
        // 只在 Google 完成登入時更新資料，並使用 Google 提供的穩定帳號識別碼。
        const { stdout } = await runPythonModule("web_user", [], {
          timeout: 15_000,
          input: JSON.stringify({
            subject: account.providerAccountId,
            name: user.name,
            email: user.email,
            // Gmail 地址由 Google 管理。Workspace 地址需有網域與已驗證的標記。
            emailVerified: user.email?.toLowerCase().endsWith("@gmail.com") === true
              || (profile?.email_verified === true && typeof profile.hd === "string" && Boolean(profile.hd)),
            image: user.image,
          }),
        });
        const { id } = JSON.parse(stdout) as { id: unknown };
        if (typeof id !== "string" || !/^[1-9]\d*$/.test(id)) throw new Error("無法取得 FlightScrap 帳號編號。");
        token.flightScrapUserId = id;
      }
      return token;
    },
    session({ session, token }) {
      if (typeof token.flightScrapUserId === "string") session.user.id = token.flightScrapUserId;
      return session;
    },
  },
});

// 私人資料一律使用已驗證的工作階段，帳號編號不由查詢表單提供。
export async function currentUserId() {
  if (!googleAuthUrl()) return undefined;
  return (await auth())?.user?.id;
}
