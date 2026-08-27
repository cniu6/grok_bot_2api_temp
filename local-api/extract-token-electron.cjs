const { app, safeStorage } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const secretsPath = process.argv[2] || path.join(process.env.APPDATA, "Grok Bot", "sand-secrets.json");

app.setName("Grok Bot");
app.setPath("userData", path.dirname(secretsPath));

async function main() {
  if (!safeStorage.isEncryptionAvailable()) {
    console.error("safeStorage encryption is not available in this Electron session.");
    app.exit(1);
    return;
  }

  if (!fs.existsSync(secretsPath)) {
    console.error(`sand-secrets.json not found at ${secretsPath}`);
    app.exit(1);
    return;
  }

  const raw = fs.readFileSync(secretsPath, "utf8");
  const parsed = JSON.parse(raw);
  const accountsData = typeof parsed["cursor-accounts"] === "string" ? JSON.parse(parsed["cursor-accounts"]) : parsed["cursor-accounts"];
  const active = accountsData?.active;
  const account = accountsData?.accounts?.[active];

  if (!account) {
    console.error("No active Cursor account found in sand-secrets.json");
    app.exit(1);
    return;
  }

  const accessCiphertext = account["cursor-access-token"];
  const refreshCiphertext = account["cursor-refresh-token"];

  if (!accessCiphertext) {
    console.error("cursor-access-token not found");
    app.exit(1);
    return;
  }

  const accessToken = safeStorage.decryptString(Buffer.from(accessCiphertext, "base64"));
  const refreshToken = refreshCiphertext
    ? safeStorage.decryptString(Buffer.from(refreshCiphertext, "base64"))
    : undefined;

  const machineCiphertext = parsed["cursor-machine-id"];
  const machineId = machineCiphertext
    ? safeStorage.decryptString(Buffer.from(machineCiphertext, "base64"))
    : undefined;

  console.log(JSON.stringify({ accessToken, refreshToken, machineId }, null, 2));
  app.exit(0);
}

app.whenReady()
  .then(main)
  .catch((error) => {
    console.error(error?.message ?? String(error));
    app.exit(1);
  });
