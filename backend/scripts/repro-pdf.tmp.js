const BASE = process.env.BASE_URL || "https://chit-chat-y1zg.onrender.com";
const sfx = Date.now().toString(36);

const api = async (path, { method = "GET", token, body } = {}) => {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
};

const mkUser = async (name) => {
  const r = await api("/api/auth/register", {
    method: "POST",
    body: { fullName: name, username: `${name}${sfx}`, email: `${name}${sfx}@repro.test`, password: "Repro12345!" },
  });
  if (r.status !== 201) throw new Error(`register ${name} failed: ${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
};

const PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n",
  "latin1",
);

const main = async () => {
  const alice = await mkUser("ReproAlice");
  const bob = await mkUser("ReproBob");
  const conv = await api("/api/chats", { method: "POST", token: alice.accessToken, body: { userId: bob.user._id } });
  if (!conv.data.conversation?._id) throw new Error(`conv failed: ${conv.status} ${JSON.stringify(conv.data)}`);
  const convId = conv.data.conversation._id;

  const form = new FormData();
  form.append("conversationId", convId);
  form.append("text", "");
  form.append("clientId", `repro-pdf-${sfx}`);
  form.append("files", new Blob([PDF], { type: "application/pdf" }), "report.pdf");

  const sendRes = await fetch(`${BASE}/api/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${alice.accessToken}` },
    body: form,
  });
  const send = await sendRes.json().catch(() => ({}));
  console.log(`send: ${sendRes.status}`);
  if (!sendRes.ok) {
    console.log(JSON.stringify(send));
    process.exit(1);
  }

  const media = send.message?.media?.[0];
  console.log("media url:", media?.url);
  console.log("media type:", media?.type);

  const dl = await fetch(media.url);
  console.log("delivery status:", dl.status);
  console.log("content-type:", dl.headers.get("content-type"));
  console.log("content-disposition:", dl.headers.get("content-disposition"));
  const buf = Buffer.from(await dl.arrayBuffer());
  console.log("first bytes:", JSON.stringify(buf.subarray(0, 16).toString("latin1")));
  console.log("byte length:", buf.length);

  const proxy = await fetch(`${BASE}/api/messages/media/${send.message._id}/0`);
  console.log("proxy status:", proxy.status);
  console.log("proxy content-type:", proxy.headers.get("content-type"));
  console.log("proxy disposition:", proxy.headers.get("content-disposition"));
  const pbuf = Buffer.from(await proxy.arrayBuffer());
  console.log("proxy first bytes:", JSON.stringify(pbuf.subarray(0, 8).toString("latin1")));
};

main().catch((e) => {
  console.error("REPRO FAILED:", e.message);
  process.exit(1);
});