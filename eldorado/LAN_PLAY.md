# Play El Dorado over a local network

The host runs the game server; other players open the host's address in a browser and join the same room. All devices must be on the same trusted Wi-Fi or wired network.

## Host the game

1. On the host computer, install the server dependency once:

   ```sh
   cd eldorado
   npm install
   ```

2. Start the server from the `eldorado` directory:

   ```sh
   npm start
   ```

   The default port is `8666`. Keep this terminal open while playing.

3. Find the host computer's LAN IPv4 address:
   - **macOS:** run `ipconfig getifaddr en0` for Wi-Fi, or find the IPv4 address under **System Settings → Network → Wi-Fi → Details → TCP/IP**.
   - **Windows:** run `ipconfig` and use the IPv4 address for the active Wi-Fi or Ethernet adapter.
   - **Linux:** run `hostname -I` and use the address for the active network interface.

4. On the host, open `http://localhost:8666/eldorado/`. Select **2-Player (online)**, choose a map and card-art style, then select **Create Room**. Share the room code with the other player.

## Join from another device

1. Open `http://HOST-IP:8666/eldorado/` in a browser, replacing `HOST-IP` with the host's LAN address (for example, `http://192.168.1.25:8666/eldorado/`).
2. Select **2-Player (online)**, choose a card-art style, enter a name and the room code, then select **Join**. The host and joining player can use different styles; the choice only affects illustrations.
3. Names are optional: leave the field blank and you are called **Player 2** (the room creator is **Player 1**).
4. Both players stay in the waiting lobby until the host selects **Start Expedition**. The starting player is then chosen at random — each device's HUD shows "Your turn" or "Opponent's turn", so check whose turn it is before playing.

The game uses the same port for the web page and live game connection; no separate WebSocket port is needed.

## If the connection fails

- Allow incoming connections for Node.js on the host's **private/local network** when prompted by its firewall. If configuring a rule manually, allow TCP port `8666`.
- Make sure both devices are on the same non-guest network. Guest Wi-Fi, client isolation, or a VPN can prevent devices from reaching each other.
- Confirm the host IP is current and the server terminal is still running.
- Double-check the room code: joining with a wrong code fails with "Room … not found" instead of joining. The host must press **Start Expedition** before any cards can be played.
- If port `8666` is already in use, start with another port (macOS/Linux: `PORT=8667 npm start`; PowerShell: `$env:PORT=8667; npm start`) and use that port in the join URL.
- Do not configure router port forwarding or expose this server to the public internet; it is intended for a trusted local network.
