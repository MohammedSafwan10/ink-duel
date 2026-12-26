# Multiplayer plan

Status: **not built yet.** Saved for later.

## Goal
Two people play each other from a shared link, at no extra cost, and a viral spike does not take the site down.

## Hosting
| Part | Where |
|---|---|
| Game files (about 1.5 MB per visitor, compressed) | Cloudflare Pages, free static bandwidth |
| Matchmaking and fallback relay | small Node server on a self-hosted Coolify VM (Oracle Always Free Ampere A1: 2 OCPU, 12 GB, 10 TB/month outbound) |
| Match data | WebRTC data channel, browser to browser |

If a direct connection fails, the match is relayed through the server over WebSocket.

## Matching
- **Challenge a friend:** share a link, the friend taps to join.
- **Play now:** pairs you with whoever is waiting.
- **Nobody waiting:** a bot after a few seconds, labelled as a bot.

## Capacity (estimates, not load tested)
- 100,000 visitors: about 150 GB of files. Fine.
- A few hundred concurrent players relayed through the server: very likely fine.
- 100,000 concurrent players relayed: not possible. At about 6 KB/s per player that is about 4.8 Gbps, and 10 TB would be used in under 5 hours.

Bandwidth is the first limit, so a Rust rewrite would not help with it. Reuse the TypeScript rules in `src/core`.

## Build order
1. Friend link (WebRTC with WebSocket fallback).
2. Play now queue.
3. Deploy.
4. Load test before announcing it.

## Open points
- One browser has to run the match in a direct connection, so cheating is easier. Acceptable for casual play, not for rankings.
- Send inputs from the guest, snapshots from the host, and predict the guest's own movement to hide lag.
- One server has no redundancy, and Oracle can reclaim idle free instances.

## Sources
- https://leanopstech.com/blog/oracle-cloud-always-free-limits/
- https://developers.cloudflare.com/pages/functions/pricing/
