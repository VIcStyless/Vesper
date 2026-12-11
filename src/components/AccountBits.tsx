import { Crown, WifiOff } from "lucide-react";
import { useT } from "../i18n";
import type { Account } from "../lib/types";
import { Badge } from "./ui";

/** Player names as the game accepts them: 3-16 letters, digits or underscores. */
export const isPlayerName = (name: string) => /^[A-Za-z0-9_]{3,16}$/.test(name);

/** Avatar URL for an account. Offline and demo profiles show the default skin, never another player's. */
export function accountAvatar(a: Account, kind: "body" | "avatar", size: number) {
  const id = a.kind === "offline" || a.uuid.startsWith("demo-") ? "MHF_Steve" : a.uuid;
  return `https://mc-heads.net/${kind}/${id}/${size}`;
}

/** True when a Microsoft account with a verified Java Edition license is signed in. */
export function hasLicensedAccount(accounts: Account[]) {
  return accounts.some((a) => a.kind === "msa" && a.ownsGame);
}

export function AccountBadge({ account }: { account: Account }) {
  const t = useT();
  if (account.kind === "offline") return <Badge><WifiOff size={11} /> {t("accounts.offline")}</Badge>;
  return account.ownsGame ? <Badge tone="success"><Crown size={11} /> {t("accounts.premium")}</Badge> : <Badge tone="warning">{t("accounts.demoOnly")}</Badge>;
}
