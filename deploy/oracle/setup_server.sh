#!/usr/bin/env bash
# One-time setup of a fresh Ubuntu 24.04 server for the Synapsed API. Run as the default user (ubuntu) with sudo:
#     bash setup_server.sh
# Safe to run again. It does not touch /opt/synapsed/.env.
set -euo pipefail

echo "== updates and basic protection"
sudo apt-get update -y
sudo DEBIAN_FRONTEND=noninteractive apt-get upgrade -y
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y unattended-upgrades fail2ban curl ca-certificates iptables-persistent
sudo systemctl enable --now fail2ban unattended-upgrades

echo "== 4 GB swap (the name models are memory hungry)"
if ! swapon --show | grep -q /swapfile; then
  sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

echo "== Docker"
if ! command -v docker >/dev/null; then
  curl -fsSL https://get.docker.com | sudo sh
fi
sudo usermod -aG docker "$USER"
sudo systemctl enable --now docker

echo "== open ports 80 and 443 in the server's own firewall (Oracle's Ubuntu image blocks them by default)"
for port in 80 443; do
  sudo iptables -C INPUT -p tcp --dport "$port" -j ACCEPT 2>/dev/null || sudo iptables -I INPUT 6 -p tcp --dport "$port" -j ACCEPT
done
sudo netfilter-persistent save

echo "== app folder"
sudo mkdir -p /opt/synapsed && sudo chown "$USER":"$USER" /opt/synapsed

echo "== done. Log out and back in once so the docker group applies."
