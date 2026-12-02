const express = require("express");
const cors = require("cors");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

const otpStore = new Map(); // mobile -> { otp, expiresAt }

app.get("/", (req, res) => {
  res.json({ ok: true, service: "royal66-payment-server" });
});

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

app.listen(PORT, () => {
  console.log(`ROYAL66 payment server running on port ${PORT}`);
});
