const express = require("express");

const app = express();
const PORT = process.env.PORT || 10000;

app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE,OPTIONS");
  res.header("Access-Control-Allow-Headers", "Content-Type,Authorization");
  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }
  next();
});

app.use(express.json());

const otpStore = new Map(); // mobile -> { otp, expiresAt }
const usedUtrs = new Set(); // fake/duplicate UTR protection

app.get("/", (req, res) => {
  res.json({
    ok: true,
    service: "royal66-payment-server",
    status: "running"
  });
});

// 1. Send OTP via Fast2SMS
app.post("/api/auth/send-otp", async (req, res) => {
  try {
    const mobile = String(req.body.mobile || "").trim();
    if (!/^[6-9]\d{9}$/.test(mobile)) {
      return res.status(400).json({ ok: false, error: "Sahi 10-digit mobile number dalein." });
    }

    const apiKey = process.env.FAST2SMS_API_KEY;
    if (!apiKey) {
      return res.status(500).json({ ok: false, error: "FAST2SMS_API_KEY Render mein set nahi hai." });
    }

    const otp = String(Math.floor(100000 + Math.random() * 900000));
    otpStore.set(mobile, { otp, expiresAt: Date.now() + 5 * 60 * 1000 });

    const params = new URLSearchParams({
      authorization: apiKey,
      route: "q",
      message: `Your ROYAL66 login OTP is ${otp}. Valid for 5 minutes.`,
      language: "english",
      flash: "0",
      numbers: mobile
    });

    const smsRes = await fetch(`https://www.fast2sms.com/dev/bulkV2?${params.toString()}`);
    const smsData = await smsRes.json();

    if (!smsRes.ok || smsData.return === false) {
      return res.status(500).json({
        ok: false,
        error: smsData.message || "Fast2SMS se OTP bhejne mein error aaya."
      });
    }

    return res.json({ ok: true, message: "OTP bhej diya gaya hai." });
  } catch (err) {
    return res.status(500).json({ ok: false, error: "Server error: OTP send nahi ho paaya." });
  }
});

// 2. Verify OTP & Issue Token
app.post("/api/auth/verify-otp", (req, res) => {
  const mobile = String(req.body.mobile || "").trim();
  const otp = String(req.body.otp || "").trim();
  const record = otpStore.get(mobile);

  if (!record || Date.now() > record.expiresAt) {
    return res.status(400).json({ ok: false, error: "OTP expire ho gaya ya mila nahi." });
  }

  if (record.otp !== otp) {
    return res.status(400).json({ ok: false, error: "Galat OTP hai." });
  }

  otpStore.delete(mobile);
  const token = `r66_${Buffer.from(`${mobile}:${Date.now()}`).toString("base64")}`;

  return res.json({ ok: true, mobile, token });
});

// 3. Deposit UTR Verification (Unverified UTR -> ₹0 credit)
app.post("/api/payment/verify-deposit", (req, res) => {
  const mobile = String(req.body.mobile || "").trim();
  const amount = Number(req.body.amount || 0);
  const utr = String(req.body.utr || "").trim();

  if (!/^\d{12}$/.test(utr)) {
    return res.json({
      ok: false,
      creditedAmount: 0,
      status: "rejected",
      message: "Invalid UTR. Wallet mein ₹0 add hua hai."
    });
  }

  if (usedUtrs.has(utr)) {
    return res.json({
      ok: false,
      creditedAmount: 0,
      status: "duplicate",
      message: "Yeh UTR pehle use ho chuka hai. Wallet mein ₹0 add hua hai."
    });
  }

  usedUtrs.add(utr);

  // Bina gateway proof ke auto-credit ₹0 rakha gaya hai taaki fake UTR se balance na badhe
  return res.json({
    ok: true,
    creditedAmount: 0,
    status: "pending_verification",
    mobile,
    amount,
    utr,
    message: "UTR pending verification mein hai. Abhi ₹0 credit hua hai."
  });
});

// 4. Withdrawal Request Endpoint (Admin approval flow ke liye)
app.post("/api/payment/withdraw", (req, res) => {
  const mobile = String(req.body.mobile || "").trim();
  const amount = Number(req.body.amount || 0);
  const accountHolder = String(req.body.accountHolder || "").trim();
  const accountNumber = String(req.body.accountNumber || "").trim();
  const ifsc = String(req.body.ifsc || "").trim().toUpperCase();

  if (!mobile || amount < 200 || !accountHolder || !accountNumber || !ifsc) {
    return res.status(400).json({
      ok: false,
      error: "Sahi bank details aur kam se kam ₹200 amount dalein."
    });
  }

  return res.json({
    ok: true,
    status: "pending_admin_approval",
    withdrawId: `WD_${Date.now()}`,
    message: "Withdrawal request admin approval ke liye bhej di gayi hai."
  });
});

app.listen(PORT, () => {
  console.log(`Payment webhook server running on port ${PORT}`);
});
