const express = require("express");
const crypto = require("crypto");

const app = express();

// Webhook signature verify karne ke liye raw body zaroori hoti hai
app.post(
  "/api/payments/webhook",
  express.raw({ type: "application/json" }),
  async (req, res) => {
    try {
      const webhookSecret = process.env.PAYMENT_WEBHOOK_SECRET;
      const receivedSignature = req.headers["x-payment-signature"] || "";

      if (!webhookSecret || !receivedSignature) {
        return res.status(401).json({ ok: false, error: "Missing signature" });
      }

      // Gateway ke HMAC signature se payload verify karein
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

      // Sirf verified successful payment event par hi credit karein
      if (event.event === "payment.captured" && event.payload?.status === "paid") {
        const orderId = String(event.payload.orderId || "");
        const utr = String(event.payload.utr || "");
        const amount = Number(event.payload.amount || 0);

        if (!orderId || !Number.isFinite(amount) || amount < 100) {
          return res.status(400).json({ ok: false, error: "Invalid payment payload" });
        }

        // Yahan apne DB/storage mein check karein:
        // 1) Kya yeh orderId / utr pehle hi credit ho chuka hai? (Agar haan -> skip / already processed)
        // 2) Kya amount order ke expected amount ke barabar hai?
        // 3) Tabhi user wallet mein `amount` add karein aur status "Credited" mark karein.

        return res.status(200).json({ ok: true, status: "credited", orderId, utr });
      }

      return res.status(200).json({ ok: true, ignored: true });
    } catch (err) {
      return res.status(500).json({ ok: false, error: "Webhook processing failed" });
    }
  }
);

app.use(express.json());

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Payment webhook server running on port ${PORT}`);
});