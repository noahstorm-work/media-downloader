# Installing Media Downloader

Download the installer for your platform from the
[latest release](https://github.com/noahstorm-work/media-downloader/releases/latest).

| Platform | Files                                                 |
| -------- | ----------------------------------------------------- |
| Windows  | `.exe` (NSIS installer, recommended) or `.msi`        |
| macOS    | `.dmg` — `aarch64` for Apple Silicon, `x64` for Intel |
| Linux    | `.AppImage`, `.deb` or `.rpm`                         |

The builds are **not code-signed**. That is a deliberate trade-off for a free
open-source project: certificates cost money every year. The trade-off is a
one-time warning from Windows SmartScreen or macOS Gatekeeper on first launch.
The steps below get past it, and the section after that lets you check that the
file really came from this repository.

## Windows

1. Run the `.exe` (or `.msi`). Windows shows **"Windows protected your PC"**.
2. Click **More info**, then **Run anyway**.
3. Finish the installer and launch Media Downloader from the Start menu.

If you use the `.msi`, Windows may ask for permission to install a
less-common app; choose **Yes**.

## macOS

1. Open the `.dmg` and drag **Media Downloader** into **Applications**.
2. The first launch is blocked with _"Media Downloader cannot be opened because
   the developer cannot be verified."_
3. Open **System Settings → Privacy & Security**, scroll down, and click
   **Open Anyway** next to Media Downloader. Confirm with Touch ID or your
   password.

On macOS 14 and earlier you can instead right-click the app, choose **Open**,
and confirm once. If the app was downloaded by a script or another tool and the
dialog does not appear, remove the quarantine flag:

```bash
xattr -dr com.apple.quarantine "/Applications/Media Downloader.app"
```

The app is built on GitHub's macOS runners from the code in this repository, so
you can inspect exactly what went into it (see the provenance check below).

## Linux

**AppImage**

```bash
chmod +x Media.Downloader_0.21.0_amd64.AppImage
./Media.Downloader_0.21.0_amd64.AppImage
```

If your distribution does not have FUSE 2 installed, run it with
`--appimage-extract-and-run` instead.

**Debian / Ubuntu**

```bash
sudo apt install ./Media.Downloader_0.21.0_amd64.deb
```

**Fedora / openSUSE**

```bash
sudo rpm -i Media.Downloader-0.21.0-1.x86_64.rpm
```

## Engines

yt-dlp and the Deno JS runtime ship with the app, so there is nothing to install
before the first download. ffmpeg is too large to bundle; **Settings > Engine**
has a one-click **Install ffmpeg** button that downloads the pinned ffmpeg and
ffprobe builds, checks their SHA-256, and stores them in the app's data folder.
The download is about 165 MB. If one-click setup is unavailable for your
platform, install ffmpeg yourself and put it on your `PATH`.

The app only downloads ffmpeg from
[github.com/eugeneware/ffmpeg-static](https://github.com/eugeneware/ffmpeg-static)
and refuses a file whose checksum does not match the pinned value.

## Verifying a download

Every release publishes `SHA256SUMS.txt` next to the installers, and every
installer has a signed build provenance record.

**Checksum**

Windows PowerShell:

```powershell
Get-FileHash .\Media.Downloader_0.21.0_x64-setup.exe -Algorithm SHA256
```

macOS:

```bash
shasum -a 256 ~/Downloads/Media.Downloader_0.21.0_aarch64.dmg
```

Linux (checks every file you downloaded):

```bash
sha256sum -c SHA256SUMS.txt --ignore-missing
```

Compare the printed hash with the matching line in `SHA256SUMS.txt`. If they
differ, delete the file and download it again.

**Provenance**

With the [GitHub CLI](https://cli.github.com/) installed:

```bash
gh attestation verify Media.Downloader_0.21.0_x64-setup.exe \
  --repo noahstorm-work/media-downloader
```

A successful check means the file was built by this repository's release
workflow from a specific commit, not uploaded by hand.

## Updating

Media Downloader 0.3.0 and later update themselves:

- At launch the app asks GitHub for the latest release manifest. This is a small
  JSON request; nothing is downloaded until you ask.
- **Settings → Updates** shows the current version, lets you check manually, and
  offers **Download update** followed by **Install and restart**.
- Update packages are signed with the project's update key and verified before
  they are installed, even though the installers themselves are not
  OS-signed. The public key is in
  [`src-tauri/tauri.conf.json`](src-tauri/tauri.conf.json).
- On Linux, in-app updates work for the **AppImage**, `.deb` and `.rpm`
  builds. Package installs may ask for your password through PolicyKit
  (`pkexec`); if that is not available on your system, install the new package
  from the release page instead. Your library and settings are kept either way.
- Turn the launch check off in **Settings → Updates** if you prefer to update
  manually. Manual checks always work.

You can always install a new release by downloading it from the releases page;
your library, queue and settings are kept in the app's data folder and are not
touched by an update.

## Uninstalling

- **Windows** — Settings → Apps → Media Downloader → Uninstall.
- **macOS** — move the app from Applications to the Trash.
- **Linux** — `sudo apt remove media-downloader` (or the RPM equivalent), or
  delete the AppImage.

Your downloads stay wherever you saved them. The app's database and settings
live under `%APPDATA%\media-downloader` (Windows),
`~/Library/Application Support/media-downloader` (macOS), or
`~/.local/share/media-downloader` (Linux); delete that folder to start fresh.
