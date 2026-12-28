// 舊的 Threads 書籤改導向票價走勢。

import { redirect } from "next/navigation";

export default function ThreadsPage() {
  redirect("/history");
}
