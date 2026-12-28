// 在伺服器讀取登入狀態，並提供 Google 登入與 FlightScrap 登出。

import { CircleUserRound } from "lucide-react";
import type { Metadata } from "next";
import { AuthError } from "next-auth";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth, googleAuthUrl, signIn, signOut } from "../../auth";
import { runEmailSettings, type EmailSettings } from "../../lib/email-settings";
import { PageHeading } from "../page-heading";
import { EmailSettingsPanel } from "./email-settings-panel";

export const metadata: Metadata = { title: "帳號｜FlightScrap" };

async function signInWithGoogle() {
  "use server";
  if (!googleAuthUrl()) redirect("/account");

  try {
    await signIn("google", { redirectTo: "/account" });
  } catch (error) {
    if (error instanceof AuthError) redirect("/account?error=SignIn");
    throw error;
  }
}

async function signOutOfFlightScrap() {
  "use server";
  if (!googleAuthUrl()) redirect("/account");

  await signOut({ redirectTo: "/account" });
}

async function readEmailSettings(userId: string): Promise<EmailSettings | null> {
  try {
    const result = await runEmailSettings(userId);
    return "error" in result ? null : result;
  } catch (error) {
    console.error("FlightScrap could not read email preferences:", error);
    return null;
  }
}

export default async function AccountPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string | string[] }>;
}) {
  const authUrl = googleAuthUrl();
  // 讓登入頁與 Google 回呼使用同一個主機，瀏覽器才能傳回驗證 Cookie。
  if (authUrl && (await headers()).get("host") !== authUrl.host) {
    redirect(new URL("/account", authUrl).href);
  }
  const user = authUrl ? (await auth())?.user : undefined;
  const { error } = await searchParams;
  const email = user?.id ? await readEmailSettings(user.id) : null;

  return (
    <main className="shell-width main-content">
      <PageHeading title="帳號" icon={<CircleUserRound size={25} />} showRoute={false} />
      <section className="account-card history-card" aria-labelledby="account-status">
        {!authUrl ? (
          <>
            <h2 id="account-status">尚未設定 Google 登入</h2>
            <p>請依專案 README 設定 Google OAuth 憑證，並重新啟動網站。</p>
          </>
        ) : user?.id ? (
          <>
            <h2 id="account-status">已登入</h2>
            {user.name && <p>{user.name}</p>}
            {user.email && <p>{user.email}</p>}
            <form action={signOutOfFlightScrap}>
              <button className="secondary-button" type="submit">登出 FlightScrap</button>
            </form>
          </>
        ) : (
          <>
            <h2 id="account-status">登入 FlightScrap</h2>
            {user && <p>請重新使用 Google 登入，建立你的 FlightScrap 帳號紀錄。</p>}
            {error && (
              <p className="form-notice" role="alert">
                {error === "AccessDenied" ? "Google 登入已取消或未獲授權。" : "Google 登入未完成，請再試一次。"}
              </p>
            )}
            <form action={signInWithGoogle}>
              <button className="submit" type="submit">使用 Google 帳號登入</button>
            </form>
          </>
        )}
      </section>
      {user?.id && (email ? (
        <EmailSettingsPanel initial={email} />
      ) : (
        <section className="account-card history-card" aria-labelledby="email-settings-error">
          <h2 id="email-settings-error">票價 Email 通知</h2>
          <p>現在無法讀取設定。請重新整理帳號頁。</p>
        </section>
      ))}
    </main>
  );
}
