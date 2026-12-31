# Hitster companion page

Static HTTPS player-profile page for Hitster (PKCE S256, user-top-read only, no backend, no analytics, no tokens stored).

Deployed automatically from the repository root (GitHub Pages): https://decsed.github.io/hitster-companion/

The page derives a compact, token-free profile locally in the player's browser and displays a transfer QR/text code. Raw tokens and Spotify responses are discarded.

This repository contains only static deployable files: public Spotify Client ID and the exact redirect/page URL are public client configuration, never a secret.
