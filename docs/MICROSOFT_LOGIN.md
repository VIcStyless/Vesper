# Setting up Microsoft sign-in

Vesper's sign-in code is complete: Microsoft device-code login, Xbox Live, XSTS, Minecraft services, the ownership check and token refresh. What it needs is an **application (client) ID that Microsoft has approved for Minecraft**. Every third-party launcher must register its own; nobody else can do it for you, because the app is registered under your Microsoft account.

## 1. Register the application (about 5 minutes)

1. Open the **Microsoft Entra admin center**, <https://entra.microsoft.com>, or the Azure portal, and sign in with your Microsoft account. A free Azure account is enough.
2. Go to **Applications → App registrations → New registration**.
   - **Name:** `Vesper`
   - **Supported account types:** *Personal Microsoft accounts only*. Vesper signs in through the `consumers` endpoint, which is where Minecraft accounts live.
   - **Redirect URI:** leave it empty. Vesper uses the device-code flow, which doesn't need one.
3. Press **Register**, then copy the **Application (client) ID**. It's a GUID like `1a2b3c4d-…`.
4. Open **Authentication**. Under *Advanced settings*, set **Allow public client flows** to **Yes** and save. Without this, Microsoft rejects the device-code sign-in.

No API permissions or client secret are needed. Vesper asks for the `XboxLive.signin offline_access` scopes when someone signs in.

## 2. Ask Mojang to approve it

New application IDs can't use the Minecraft API until Mojang approves them.

1. Fill in the form at <https://aka.ms/mce-reviewappid> with the client ID from step 1, the launcher's name (Vesper), and its website: <https://vicstyless.github.io/Vesper/>.
2. Wait for the reply. Reviews usually take from a few days to a few weeks.

Until the ID is approved, sign-in gets as far as Xbox Live and then stops. Vesper then says: *"Minecraft services refused this application. The configured client ID has not been approved for Minecraft API access"*. That message means step 2 is still pending, not that something is broken.

## 3. Put the ID in Vesper

- **To try it yourself right away:** open *Settings → Accounts* in Vesper, paste the ID and sign in.
- **To ship it to everyone:** store it for the release builds, which bake it into the app:

  ```sh
  gh secret set VESPER_MSA_CLIENT_ID --env release -R VIcStyless/Vesper
  # paste the client ID when asked
  ```

  The next release (`pnpm release:bump …`, then push the tag; see [RELEASING.md](RELEASING.md)) will have sign-in working out of the box. A client ID isn't a password, since every launcher ships its own inside the app, but keeping it as a secret stops forks from accidentally publishing under your registration.

## Premium, demo and offline

- **Premium:** a Microsoft account that owns Minecraft: Java Edition. It plays online, on any server, with its skin.
- **Demo:** a Microsoft account without the game plays the official demo. Vesper adds `--demo` automatically.
- **Offline profiles:** any player name, for single player, LAN and servers in offline mode. They unlock only while a premium account is signed in to Vesper, the same rule other established launchers follow. Vesper never offers cracked play of the full game.
