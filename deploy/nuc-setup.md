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

*Filled in once navi-core exists: cloning into `/opt/navi`, what goes in `core.env`, and
enabling the `navi-core` service.*
