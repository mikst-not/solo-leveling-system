// خادم الدفع: المفتاح الخاص يُقرأ هنا فقط ولا يصل أبداً إلى المتصفح.
import { getStore } from "@netlify/blobs";
import { createHmac, timingSafeEqual, randomUUID } from "node:crypto";

// السعر يُحدد هنا فقط: 700 = 7.00 دولار (بأصغر وحدة للعملة)
const PRICE = { amount: 700, currency: "USD" };

export const config = { path: "/api/*" };

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

const keys = () => {
  const pri = (process.env.YOUCANPAY_PRIVATE_KEY || "").trim();
  const pub = (process.env.YOUCANPAY_PUBLIC_KEY || "").trim();
  return { pri, pub, sandbox: pri.startsWith("pri_sandbox_") };
};

// مخزن منفصل للتجربة حتى لا تمنح المدفوعات الوهمية نسخة مميزة حقيقية
const store = () =>
  getStore({ name: keys().sandbox ? "billing-sandbox" : "billing-live", consistency: "strong" });

async function currentUser(req) {
  const auth = req.headers.get("authorization") || "";
  if (!auth.startsWith("Bearer ")) return null;
  const res = await fetch(new URL("/.netlify/identity/user", req.url), {
    headers: { authorization: auth },
  });
  if (!res.ok) return null;
  const user = await res.json();
  return user && user.id ? user : null;
}

async function checkout(req, context) {
  const user = await currentUser(req);
  if (!user) return json({ error: "login" }, 401);
  if (await store().get("pro/" + user.id)) return json({ pro: true });

  const { pri, pub, sandbox } = keys();
  if (!pri || !pub) return json({ error: "مفاتيح الدفع غير مضبوطة في Netlify" }, 500);

  const orderId = randomUUID();
  await store().setJSON("order/" + orderId, { uid: user.id, ...PRICE, at: Date.now() });

  const form = new FormData();
  form.set("pri_key", pri);
  form.set("amount", String(PRICE.amount));
  form.set("currency", PRICE.currency);
  form.set("order_id", orderId);
  form.set("customer_ip", context.ip || "127.0.0.1");
  form.set("success_url", new URL("/?paid=1", req.url).href);
  form.set("error_url", new URL("/?paid=0", req.url).href);

  const res = await fetch(`https://youcanpay.com/${sandbox ? "sandbox/" : ""}api/tokenize`, {
    method: "POST",
    headers: { accept: "application/json" },
    body: form,
  });
  const data = await res.json().catch(() => ({}));
  const token = typeof data.token === "string" ? data.token : data.token && data.token.id;
  if (!res.ok || !token) {
    console.error("tokenize failed", res.status, JSON.stringify(data));
    return json({ error: "رفضت YouCan Pay الطلب: " + (data.message || res.status) }, 502);
  }
  return json({ token, publicKey: pub });
}

function validSignature(raw, signature, key) {
  const given = Buffer.from(signature || "");
  const candidates = [raw];
  try { candidates.push(JSON.stringify(JSON.parse(raw))); } catch {}
  // التوثيق يوقّع النص الخام، وبعض مكتبات YouCan توقّع JSON المعاد ترميزه
  return candidates.some((text) => {
    const expected = Buffer.from(createHmac("sha256", key).update(text).digest("hex"));
    return expected.length === given.length && timingSafeEqual(expected, given);
  });
}

// في الوضع الحقيقي نتأكد من العملية مباشرة من YouCan Pay
async function confirmedByApi(pri, id, orderId) {
  const res = await fetch("https://youcanpay.com/api/v2/transactions?limit=50&sort_order=desc", {
    headers: {
      accept: "application/json",
      authorization: "Basic " + Buffer.from(pri + ":").toString("base64"),
    },
  });
  if (!res.ok) return false;
  const { data = [] } = await res.json();
  return data.some((t) => t.id === id && t.order_id === orderId && t.status === "paid");
}

async function webhook(req) {
  const { pri, sandbox } = keys();
  const raw = await req.text();
  if (!pri || !validSignature(raw, req.headers.get("x-youcanpay-signature"), pri))
    return json({ error: "bad signature" }, 403);

  const event = JSON.parse(raw);
  const tx = (event.payload && event.payload.transaction) || {};
  const db = store();
  const order = tx.order_id && (await db.get("order/" + tx.order_id, { type: "json" }));
  if (!order) return json({ ok: true, ignored: "unknown order" });

  if (event.event_name === "transaction.refunded") {
    await db.delete("pro/" + order.uid);
    return json({ ok: true });
  }
  if (event.event_name !== "transaction.paid") return json({ ok: true });

  // للبطاقات بعملة أجنبية يكون المبلغ الأصلي في base_amount
  const matches = [
    [tx.amount, tx.currency],
    [tx.base_amount, tx.base_currency],
  ].some(([a, c]) => Number(a) === order.amount && String(c).toUpperCase() === order.currency);
  if (!matches) {
    console.error("amount mismatch", JSON.stringify(tx));
    return json({ error: "amount mismatch" }, 400);
  }
  if (!sandbox && !(await confirmedByApi(pri, tx.id, tx.order_id)))
    return json({ error: "not confirmed" }, 409);

  await db.setJSON("pro/" + order.uid, { order: tx.order_id, transaction: tx.id, at: Date.now() });
  return json({ ok: true });
}

export default async (req, context) => {
  const route = new URL(req.url).pathname.replace(/^\/api\//, "");
  try {
    if (route === "me" && req.method === "GET") {
      const user = await currentUser(req);
      if (!user) return json({ error: "login" }, 401);
      return json({ pro: Boolean(await store().get("pro/" + user.id)) });
    }
    if (route === "checkout" && req.method === "POST") return await checkout(req, context);
    if (route === "webhook" && req.method === "POST") return await webhook(req);
    return json({ error: "not found" }, 404);
  } catch (err) {
    console.error(err);
    return json({ error: "خطأ في الخادم" }, 500);
  }
};
