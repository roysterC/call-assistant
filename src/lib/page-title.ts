import type { Metadata } from "next";
import { cookies } from "next/headers";
import { DEFAULT_LANG, LANG_COOKIE, isLang } from "@/lib/i18n";
import { messagesFor } from "@/lib/i18n/load";

/**
 * A signed-out page's tab title in the language this person chose
 * ("Start your free trial · Kikai"), so the tab says which page it is. For a
 * route's layout.tsx, whose page is a client component and cannot export
 * metadata itself.
 */
export async function titleFor(read: (m: ReturnType<typeof messagesFor>) => string): Promise<Metadata> {
  const chosen = (await cookies()).get(LANG_COOKIE)?.value;
  const messages = messagesFor(isLang(chosen) ? chosen : DEFAULT_LANG);
  return { title: `${read(messages)} · Kikai` };
}
