# Move NanoClaw to home-mini

## Goal

Run the whole NanoClaw install on home-mini instead of 2389-mini. That covers all nine agents, the one Telegram bot, and the one DB. Wes's work stays on 2389-mini, and Wes reaches it over Tailscale.

## End state

- home-mini runs the service with the same bot, `store/`, `groups/` and `data/`. 2389-mini runs no NanoClaw.
- `ssh_localhost` takes its target from the group's `containerConfig.sshHost` and defaults to `localhost`.
  - Wes's is set to 2389-mini, where his coding agents, herdr, ccvault and hindsight live.
  - Every other agent with host access operates home-mini.
- The 2389-mini node is shared into the home tailnet. That is the only link between the two networks.
- Hal reaches the Proxmox and arr MCP servers on the LAN directly, so his `hostRelays` are removed.
- The nightly repo snapshot moves from Wes to Fred, because the checkout now lives on home-mini.

## Not doing

- Running two instances or a second bot.
- Changing prompts beyond the snapshot task.
- Installing ccvault on home-mini. Its future is undecided.

## Known gaps

The tasks that read nanoclaw sessions through ccvault will see stale data until ccvault's replacement is decided. These are Fred's skill review, Wes's nanoclaw standup and Wes's two autonomy reviews.

## Migration

1. Share 2389-mini into the home tailnet, then check that home-mini can `ssh 2389-mini`.
2. Prepare home-mini:
   - install Node 20, Apple container and a checkout of `detour1999/nanoclaw`
   - copy `.env` (the OAuth and 1Password service-account tokens make every login non-interactive)
   - build the container image
   - install the launchd plist
3. Merge the `sshHost` change.
4. Cut over:
   - stop launchd on 2389-mini
   - copy `store/`, `groups/` and `data/`
   - set Wes's `sshHost`, rewrite Hal's MCP URLs, and move the snapshot task
   - start launchd on home-mini
5. Smoke test:
   - message Fred
   - have Wes run `herdr agent list` across the bridge
   - trigger one Hal health check

## Rollback

Leave the 2389-mini install unloaded for a week. Rolling back means copying `store/` back and loading launchd.

## What would show this is wrong

Wes's 30-minute collector has to finish inside `ssh_localhost`'s 30-second timeout across the bridge. Time one run before cutover. If it doesn't fit, raise the timeout before moving.
