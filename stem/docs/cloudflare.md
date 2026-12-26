# STEM in TempoDojo

TempoDojo runs on Cloudflare, STEM on your NAS. This page connects them, without opening a port or buying a domain.

```
phone → TempoDojo's /api/stem/ → stem-gateway → tunnel → NAS, only the part for TempoDojo
```

- `stem-gateway` is a small program at Cloudflare without an address of its own. It turns away everyone without a valid pass.
- The tunnel is a connection that the NAS makes to Cloudflare. It leads only to the part for TempoDojo, not to the admin site.

> Not tried on the real NAS yet. A trial with the same parts on a PC worked. Names in Cloudflare's dashboard may differ a little.

## What you need

- The NAS set up with [setup-nas.md](setup-nas.md). It sends you here for step 1 and then on to step 3.
- The Cloudflare account that TempoDojo runs in. **Turn on two-factor sign-in.** Whoever controls that account could point the tunnel at
  any device in your home network, the NAS's own pages and the admin site included. Those still ask for their passwords.
- On a PC: Node, this repository, and `npx wrangler@4.177.0 login`.

## Connecting

1. **Make the tunnel.** In Cloudflare's dashboard: **Workers VPC > Tunnels > Create**, name `stem`. Note its ID. From the command it shows,
   copy only the token, the long text that starts with `eyJ`. It is a password.
2. **Start it on the NAS:** put the token in `.env` as `TUNNEL_TOKEN`, and start the project as in setup-nas.md. The dashboard shows the
   tunnel as healthy after a moment. If not, look at the log of the container `tunnel`. The NAS must be allowed to send to UDP port 7844,
   which it is unless you block it.
3. **Tell Cloudflare where it leads**, on the PC. Use the tunnel's ID, and your own address if you changed `STEM_TUNNEL_NET`:

   ```sh
   npx wrangler@4.177.0 vpc service create stem --type http --tunnel-id <tunnel ID> --ipv4 172.30.86.2 --http-port 8422
   ```

   Put the ID it shows into `apps/stem-gateway/wrangler.jsonc` as `service_id`. That ID isn't secret.
4. **Make the two keys:** in Container Manager, open the terminal of the container `app` and run

   ```sh
   python -m stemapp.nas new-app-key
   ```

5. **Put the gateway in place**, on the PC in `apps/stem-gateway`. The last two ask for the keys, so take care not to mix them up:

   ```sh
   npx wrangler@4.177.0 deploy
   npx wrangler@4.177.0 secret put STEM_KEY
   npx wrangler@4.177.0 secret put STEM_PASS_KEY
   ```

6. **Connect TempoDojo.** In the dashboard, open TempoDojo's Pages project: **Settings > Bindings**, choose **Production**, and add a
   **Service binding** named `STEM` to `stem-gateway`. Leave **Preview** without one. Then deploy TempoDojo again.
7. **Check:** open `https://<TempoDojo>/api/stem/me`.
   - `This device is no longer active.` The gateway works. This alone doesn't prove the connection to the NAS; activating a device does.
   - `STEM can't be reached right now.` See below.

## If STEM can't be reached

TempoDojo itself keeps working, and devices stay activated. Look in this order:

1. Is the NAS on, and the tunnel healthy in the dashboard?
2. In `apps/stem-gateway`, run `npx wrangler@4.177.0 tail` and try again. It names the reason:

   | It says | Do this |
   |---|---|
   | nothing at all | step 6: the binding is missing, or TempoDojo wasn't deployed again |
   | `a key is missing` | step 5 |
   | `the NAS refuses STEM_KEY` | steps 4 and 5 |
   | `a pass that STEM_PASS_KEY doesn't fit` | steps 4 and 5. Did the NAS start with an empty database since? Then activate the devices again |
   | `the call failed`, `no answer in time` | steps 2 and 3 |
   | `an unexpected answer (503)` or `(502)` | STEM isn't running on the NAS, or is just being updated |

## Changing a key, and undoing it all

- **`STEM_KEY`:** step 4, then only `secret put STEM_KEY` from step 5. Until both are done, STEM can't be reached. Nobody is signed out. `STEM_PASS_KEY` stays the same each time.
- **The tunnel's token:** make a new one in the dashboard, put it in `.env`, and build the project again.
- **Off for now:** stop the container `tunnel` in Container Manager.
- **Off for good:** also remove the binding, the Worker `stem-gateway`, the VPC service and the tunnel in the dashboard.

## With automatic updates over SSH

On a NAS set up with [deployment.md](deployment.md), three steps differ. All are done as root in `/volume1/docker/practice-player`.

- **Step 2:** save the token in a file, take the `#` away before `STEMAPP_TUNNEL_TOKEN_FILE` in `settings.env`, and run
  `sh deploy/dsm/update.sh`. Putting the `#` back turns the tunnel off.

  ```sh
  (umask 077; cat > tunnel.txt)                  # paste the token, Enter, Ctrl+D
  chown 65532 tunnel.txt && chmod 400 tunnel.txt # the tunnel runs as this user, which can do nothing else
  ```

- **Step 4:** `docker exec stemapp-stem-blue-1 python -m stemapp.nas new-app-key`, or `green`; `docker ps` shows which one runs.
- **The logs:** `docker logs stemapp-stem-tunnel-1`. No such container? Then the path in `settings.env` is wrong.

## Limits

- Workers VPC, which joins the gateway to the tunnel, is a beta. It is free for now, and Cloudflare may change that.
- The free plan allows 100,000 requests a day. A five-minute song takes up to 360. Calls to the gateway may count twice.
- Cloudflare passes songs on and doesn't keep them. It holds the two keys. The names of people, their songs and how often they play them
  are only on the NAS. A phone keeps its pass in a cookie, for at most 400 days.
