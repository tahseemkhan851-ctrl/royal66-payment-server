const express = require("express");
const crypto = require("crypto");

const app = express();

// Verified payments aur withdrawal requests ka store
const verifiedDeposits = new Map();
const withdrawalRequests = new Map();

// 1) Webhook route sabse upar raw body ke saath rakhein
app.post(
  "/api/payments/webhook",
  express.raw({ type: "application/json" }),
  (req, res) => {
    try {
      const webhookSecret = process.env.PAYMENT_WEBHOOK_SECRET;
      const receivedSignature = req.headers["x-payment-signature"] || "";

      if (!webhookSecret || !receivedSignature) {
        return res.status(401).json({ ok: false, error: "Missing signature" });
      }

      const expectedSignature = crypto
        .createHmac("sha256", webhookSecret)
        .update(req.body)
        .digest("hex");

      const isValid =
        receivedSignature.length === expectedSignature.length &&
        crypto.timingSafeEqual(
          Buffer.from(receivedSignature),
          Buffer.from(expectedSignature)
        );

      if (!isValid) {
        return res.status(400).json({ ok: false, error: "Invalid webhook signature" });
      }

      const event = JSON.parse(req.body.toString("utf8"));

      if (event.event === "payment.captured" && event.payload?.status === "paid") {
        const orderId = String(event.payload.orderId || "").trim();
        const utr = String(event.payload.utr || "").trim();
        const amount = Number(event.payload.amount || 0);

        if (!orderId || !Number.isFinite(amount) || amount < 50) {
          return res.status(400).json({ ok: false, error: "Invalid payment payload" });
        }

        const record = {
          orderId,
          utr,
          amount,
          verified: true,
          status: "credited",
          verifiedAt: new Date().toISOString()
        };

        verifiedDeposits.set(orderId, record);
        if (utr) {
          verifiedDeposits.set(utr, record);
        }

        return res.status(200).json({ ok: true, status: "credited", orderId, utr });
      }

      return res.status(200).json({ ok: true, ignored: true });
    } catch (err) {
      return res.status(500).json({ ok: false, error: "Webhook processing failed" });
    }
  }
);

// 2) CORS middleware webhook route ke neeche rakhein
app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
  res.header("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Payment-Signature, x-admin-secret");

  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }
  next();
});

app.use(express.json());

// Health check
app.get("/api/health", (req, res) => {
  res.json({ ok: true, service: "royal66-payment-server" });
});

// Deposit verification status (fake/unverified UTR par verified: false aur amount: 0)
app.get("/api/deposits/status/:refId", (req, res) => {
  const refId = String(req.params.refId || "").trim();
  const record = verifiedDeposits.get(refId);

  if (!record || !record.verified) {
    return res.json({
      ok: true,
      verified: false,
      amount: 0,
      message: "Payment webhook se verify nahi hua hai"
    });
  }

  return res.json({
    ok: true,
    verified: true,
    orderId: record.orderId,
    utr: record.utr,
    amount: record.amount
  });
});

// User withdrawal request (admin approval ke liye Pending status mein save hogi)
app.post("/api/withdrawals/request", (req, res) => {
  const { userId, name, account, ifsc, amount } = req.body || {};
  const numericAmount = Number(amount || 0);

  if (!name || !account || !ifsc || !Number.isFinite(numericAmount) || numericAmount < 200) {
    return res.status(400).json({ ok: false, error: "Valid bank details aur min ₹200 zaroori hain" });
  }

  const id = `WD_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
  const item = {
    id,
    userId: String(userId || "GUEST"),
    name: String(name).trim(),
    account: String(account).trim(),
    ifsc: String(ifsc).trim().toUpperCase(),
    amount: numericAmount,
    status: "Pending",
    createdAt: new Date().toISOString()
  };

  withdrawalRequests.set(id, item);
  return res.status(201).json({ ok: true, withdrawal: item });
});

// Admin withdrawal list aur approval/rejection
app.get("/api/admin/withdrawals", (req, res) => {
  const adminSecret = req.headers["x-admin-secret"] || "";
  if (process.env.ADMIN_SECRET && adminSecret !== process.env.ADMIN_SECRET) {
    return res.status(401).json({ ok: false, error: "Unauthorized admin" });
  }

  return res.json({
    ok: true,
    withdrawals: Array.from(withdrawalRequests.values())
  });
});

app.post("/api/admin/withdrawals/:id/decide", (req, res) => {
  const adminSecret = req.headers["x-admin-secret"] || "";
  if (process.env.ADMIN_SECRET && adminSecret !== process.env.ADMIN_SECRET) {
    return res.status(401).json({ ok: false, error: "Unauthorized admin" });
  }

  const id = String(req.params.id || "").trim();
  const decision = String(req.body?.decision || "").trim();
  const item = withdrawalRequests.get(id);

  if (!item) {
    return res.status(404).json({ ok: false, error: "Withdrawal request nahi mili" });
  }

  if (!["Approved", "Paid", "Rejected"].includes(decision)) {
    return res.status(400).json({ ok: false, error: "Decision Approved, Paid, ya Rejected hona chahiye" });
  }

  item.status = decision;
  item.decidedAt = new Date().toISOString();
  withdrawalRequests.set(id, item);

  return res.json({ ok: true, withdrawal: item });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Payment webhook server running on port ${PORT}`);
});
