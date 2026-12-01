# Setting up the NUC

The NUC is Navi's home: an always-on Linux box that runs `navi-core`, her brain. The desktop
fairy, Telegram and the phone all talk to it. This guide gets the machine ready. Installing
navi-core itself is the last section, and it fills in once that code exists.

About an hour, most of it waiting on installs.

**The fixed points.** navi-core's own setup relies on these, so keep them as written:

| What | Where |
|---|---|
| Service user | `navi` (no login shell) |
| Navi's data (memory, mood, notes) | `/var/lib/navi` |
| Secrets and settings for the service | `/etc/navi/core.env` (readable by root and `navi` only) |
| The app itself | `/opt/navi` |
| Nightly backups | `/var/backups/navi` |

---

## 1. Install Ubuntu Server

1. Download **Ubuntu Server 24.04 LTS** and write it to a USB stick with balenaEtcher.
2. Boot the NUC from the stick (F10 at power-on opens the boot menu on most NUCs).
3. In the installer: use the whole disk, set a hostname of `navi`, create your own user, and
   tick **Install OpenSSH server**. Skip the extra snaps.
4. Reboot and remove the stick.

**In the BIOS** (F2 at power-on), find the power settings and set **After Power Failure** to
**Power On**. That way she comes back by herself after a power cut.

From here on you can work from your Mac: `ssh <you>@navi.local`.

```bash
sudo apt update && sudo apt full-upgrade -y
sudo apt install -y curl git ufw
```

Security updates install themselves (`unattended-upgrades` is on by default in Ubuntu Server).
Check with `systemctl status unattended-upgrades`.

## 2. Node 22

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
node -v   # v22.x
```

## 3. Tailscale

This is what lets your Mac and phone reach her from anywhere without opening anything to the
internet.

```bash
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up --ssh
```

Open the link it prints and sign in. Then:

- Install Tailscale on your **Mac** and **phone**, signed in to the same account.
- In the Tailscale admin console, open the `navi` machine and choose **Disable key expiry**, so
  it never drops off your network.
- Check it: `tailscale ip -4` on the NUC prints an address starting with `100.`. From your Mac,
  `ssh <you>@navi` now works from anywhere.

## 4. Firewall

Only SSH and Tailscale traffic get in.

```bash
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow OpenSSH
sudo ufw allow in on tailscale0
sudo ufw enable
```

## 5. A home for Navi

```bash
sudo useradd --system --create-home --home-dir /opt/navi --shell /usr/sbin/nologin navi
sudo install -d -o navi -g navi -m 700 /var/lib/navi
sudo install -d -o root -g navi -m 750 /etc/navi
sudo install -o root -g navi -m 640 /dev/null /etc/navi/core.env
```

`core.env` stays empty for now. It will hold her model API key, the Telegram bot token and the
token surfaces use to connect. Never commit it anywhere.

## 6. Nightly backups

Everything she is lives in `/var/lib/navi`. This keeps two weeks of nightly copies.

```bash
sudo install -d -m 700 /var/backups/navi

sudo tee /etc/systemd/system/navi-backup.service >/dev/null <<'EOF'
[Unit]
Description=Back up Navi's data

[Service]
Type=oneshot
ExecStart=/bin/sh -c 'tar -czf /var/backups/navi/navi-$(date +%%F).tar.gz -C /var/lib navi && find /var/backups/navi -name "navi-*.tar.gz" -mtime +14 -delete'
EOF

sudo tee /etc/systemd/system/navi-backup.timer >/dev/null <<'EOF'
[Unit]
Description=Back up Navi's data nightly

[Timer]
OnCalendar=*-*-* 03:30
Persistent=true

[Install]
WantedBy=timers.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now navi-backup.timer
```

Test it once: `sudo systemctl start navi-backup && ls /var/backups/navi`.

These copies live on the NUC, so a dead disk takes them too. To keep one somewhere else as well,
copy them to your Mac now and then:
`scp '<you>@navi:/var/backups/navi/*' ~/Backups/navi/` (run `sudo chmod 755 /var/backups/navi`
and `sudo chmod 644 /var/backups/navi/*` first, or copy as root over Tailscale SSH).

## 7. Ready check

All of these should pass:

```bash
node -v                              # v22.x
tailscale ip -4                      # 100.x.y.z
id navi                              # the user exists
sudo ls -ld /var/lib/navi /etc/navi  # both exist, owned as above
systemctl list-timers navi-backup    # next run tonight
```

The NUC is ready.

---

## 8. Installing navi-core

The steps follow ADR 0002 (`docs/adr/0002-core-and-surfaces.md`, § 9).

### Install the app

`/opt/navi` is the `navi` user's home from section 5, so it is owned by `navi` and already holds
a few shell files. Fetch into it as `navi`, not as root:

```bash
sudo -u navi git -C /opt/navi init -b main
sudo -u navi git -C /opt/navi remote add origin https://github.com/Ghigog/navi-agent
sudo -u navi git -C /opt/navi pull origin main
sudo -u navi sh -c 'cd /opt/navi && ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci && npm run build'
ls /opt/navi/dist/core/main.js                                  # the file the service runs
```

To update later:

```bash
sudo -u navi git -C /opt/navi pull origin main
sudo -u navi sh -c 'cd /opt/navi && ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci && npm run build'
sudo systemctl restart navi-core
```

### Configure `core.env`

Edit `/etc/navi/core.env` (`sudo nano /etc/navi/core.env`), one `KEY=value` per line, no quotes.
The values are yours; never paste them into a chat, a ticket or git.

| Key | What it is |
|---|---|
| `NAVI_CORE_TOKEN` | The shared token every surface sends to connect. Make a long random one: `openssl rand -hex 32`. |
| `NAVI_CORE_HOST` | Set it to `tailscale`, so core binds to the Tailscale address (`tailscale ip -4`) and waits for it if the interface is not up yet. Left unset, core binds to `127.0.0.1` only and no other machine can reach it. It never binds `0.0.0.0`. |
| `NAVI_CORE_PORT` | Optional; default `7420`. |
| `TELEGRAM_BOT_TOKEN` | Optional. The bot token from @BotFather. Telegram is on only when this and `TELEGRAM_ALLOWED_USER_ID` are both set. |
| `TELEGRAM_ALLOWED_USER_ID` | Optional. Your numeric Telegram user id; the only person she answers there. |
| `TELEGRAM_API_URL` | Optional. Bot API base URL override; leave it out. |
| `OPENAI_API_KEY` | Only if she uses OpenAI. With Ollama (the default) leave it out. |

`NAVI_DATA_DIR` is not in the file: the service unit sets it to `/var/lib/navi`. Core refuses to
start, with one line in the journal, if `NAVI_CORE_TOKEN` is missing.

Then lock it down. systemd reads the file as root before it drops to `navi`, so `navi` itself does
not need to read it:

```bash
sudo chmod 600 /etc/navi/core.env
sudo ls -l /etc/navi/core.env   # -rw------- 1 root navi
```

### The service

`deploy/navi-core.service` ships in the repo (the unit is shown in ADR 0002 § 9). It runs
`/usr/bin/node /opt/navi/dist/core/main.js` as `User=navi`, with `WorkingDirectory=/opt/navi`,
`EnvironmentFile=/etc/navi/core.env` and `NAVI_DATA_DIR=/var/lib/navi`, and starts after
Tailscale.

```bash
sudo install -m 644 /opt/navi/deploy/navi-core.service /etc/systemd/system/navi-core.service
sudo systemctl daemon-reload
sudo systemctl enable --now navi-core
```

### Bring over today's data

Once, so the Love Meter, memory and notes survive. On your Mac, with the service stopped on the
NUC so nothing races the copy:

```bash
# on the NUC
sudo systemctl stop navi-core

# on the Mac: copy the four files from the desktop app's userData folder into your home on the NUC
cd "$HOME/Library/Application Support/<the app's userData folder>"
scp settings.json emotion.json memory.json notes.json <you>@navi:/tmp/

# on the NUC
sudo mv /tmp/settings.json /tmp/emotion.json /tmp/memory.json /tmp/notes.json /var/lib/navi/
sudo chown navi:navi /var/lib/navi/*.json
sudo chmod 600 /var/lib/navi/*.json
sudo systemctl start navi-core
```

Core reads these files as they are. The calendar sign-in does not travel (it is tied to your Mac),
so reconnect the calendar once from the desktop.

### Ready check

```bash
systemctl is-active navi-core                          # active
systemctl is-enabled navi-core                         # enabled
sudo -u navi test -w /var/lib/navi && echo writable    # writable
sudo ss -ltnp | grep 7420                              # listening on the 100.x address, not 0.0.0.0
journalctl -u navi-core -n 30 --no-pager               # no errors; no token or key in the log
sudo systemctl kill navi-core && sleep 5 && systemctl is-active navi-core   # active: it came back by itself
```

Last, `sudo reboot`, wait a minute, then `systemctl is-active navi-core` should say `active` again.

Then connect the desktop fairy to `ws://<the 100.x address>:7420` with your token. When it
answers, navi-core is home.

### Speed check

Whether this computer can run her model fast enough to speak at a natural pace:

```bash
sudo -u navi env NAVI_DATA_DIR=/var/lib/navi npm run core -- --check
```

It sends one short fixed prompt, then prints the load time, the time to the first token and the
tokens a second, and exits `0` when she is fast enough or `1` when not. Under 10 tokens a second
is too slow to think here at speaking speed. With an online model configured it only checks that
the model's host answers, and sends no prompt. The desktop's Settings runs the same check from
"Check her home".

What a home needs: a graphics chip, or a model small enough to run at 10 tokens a second on the
processor alone. A home without either should use an online model; her model is set on the
computer where she lives, and the desktop only shows it.
